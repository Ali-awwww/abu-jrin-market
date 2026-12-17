import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import {
  addNotification,
  checkReopenedShops,
  checkRestocked,
  isOnWaitlist,
  loadDebts,
  loadNotifications,
  loadOpenAlerts,
  restoreLocalBooking,
  restoreServerBookingRow,
  saveDebts,
  setComfortableView,
  toggleOpenAlert,
  toggleWaitlistProduct,
  type LocalBooking,
  type ServerBookingRow,
} from "@/lib/local";
import { addCustomer, emptyDebtsDoc, validateCustomer } from "@/lib/debts";
import { intlPhone, VILLAGE_CENTER } from "@/lib/market";
import { parseLatest } from "@/lib/updateCheck";
import { consumeLastCapturedError, logErrorWithoutRecording } from "@/lib/error-capture";
import { useBuyerLocation } from "@/components/market/useLocation";
import { NearestButton } from "@/components/market/NearestButton";
import { useComfortableView } from "@/components/market/useComfortableView";

beforeEach(() => {
  localStorage.clear();
});

describe("v1.5.17 — location only on explicit press (Konan 2026-12-15)", () => {
  it("mounting does not request geolocation; village centre is the default; press requests", () => {
    const getCurrentPosition = vi.fn((ok: (p: unknown) => void) =>
      ok({ coords: { latitude: 36.1, longitude: 37.2 } }),
    );
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition },
    });
    const { result } = renderHook(() => useBuyerLocation());
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(result.current.pos).toEqual(VILLAGE_CENTER);
    expect(result.current.located).toBe(false);
    act(() => result.current.requestLocation());
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(result.current.pos).toEqual([36.1, 37.2]);
    expect(result.current.located).toBe(true);
  });

  it("the «الأقرب إليّ» button is the press that requests, and denial is honest", () => {
    const getCurrentPosition = vi.fn((_ok: unknown, err: (e: unknown) => void) => err({ code: 1 }));
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition },
    });
    function Harness() {
      const location = useBuyerLocation();
      return <NearestButton location={location} />;
    }
    render(<Harness />);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(screen.getByText(/المسافات الآن من مركز القرية/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /الأقرب إليّ/ }));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/لم يُسمح بالموقع/)).toBeInTheDocument();
  });

  it("success then failed re-request keeps last position with an honest message (Konan 2026-12-16)", () => {
    let fail = false;
    const getCurrentPosition = vi.fn(
      (ok: (p: unknown) => void, err: (e: unknown) => void) => {
        if (fail) err({ code: 3 });
        else ok({ coords: { latitude: 36.1, longitude: 37.2 } });
      },
    );
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition },
    });
    const { result } = renderHook(() => useBuyerLocation());
    act(() => result.current.requestLocation());
    expect(result.current.pos).toEqual([36.1, 37.2]);
    expect(result.current.located).toBe(true);
    fail = true;
    act(() => result.current.requestLocation());
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    expect(result.current.pos).toEqual([36.1, 37.2]);
    expect(result.current.located).toBe(true);
    expect(result.current.locationError).toContain("آخر موقع محدَّد");
    expect(result.current.locationError).not.toContain("مركز القرية");
  });
});

describe("v1.5.17 — parseLatest non-numeric tag (Konan 2026-12-16)", () => {
  const item = (tag: unknown, apkUrl: unknown = `https://github.com/Ali-awwww/abu-jrin-market/releases/download/${String(tag)}/app-release.apk`) => ({
    repo: "abu-jrin-market",
    tag,
    apkUrl,
    body: "جديد",
  });

  it("live shape: latest object + apps array", () => {
    const data = { latest: { repo: "other", tag: "v9.9.9", apkUrl: "https://x/y.apk" }, apps: [item("v1.5.17")] };
    expect(parseLatest(data)?.tag).toBe("v1.5.17");
  });

  it("old shape: latest array still works", () => {
    expect(parseLatest({ latest: [item("v1.5.17")] })?.tag).toBe("v1.5.17");
  });

  it("non-numeric tag is returned (up-to-date), not rejected as an error", () => {
    expect(parseLatest({ apps: [item("latest", null)] })).toEqual({
      repo: "abu-jrin-market",
      tag: "latest",
      apkUrl: "",
      body: "جديد",
    });
    expect(parseLatest({ apps: [item("", null)] })?.tag).toBe("");
  });

  it("numeric JSON tag is converted to text", () => {
    expect(parseLatest({ apps: [item(1.5)] })?.tag).toBe("1.5");
  });

  it("numeric tag without a valid apkUrl is still an honest error (null)", () => {
    expect(parseLatest({ apps: [item("v1.5.17", null)] })).toBeNull();
  });

  it("repo absent from a well-formed response is null", () => {
    expect(parseLatest({ apps: [{ repo: "other", tag: "v1.0.0", apkUrl: "https://x/y.apk" }] })).toBeNull();
  });
});

describe("v1.5.17 — restock/reopen alert not muted-and-deleted (Konan 2026-12-16)", () => {
  it("second restock within 24h after re-request keeps the waitlist entry", () => {
    toggleWaitlistProduct("p-1");
    expect(checkRestocked({ id: "p-1", name: "بطاطا", stock: 5 })).toBe(true);
    expect(isOnWaitlist("p-1")).toBe(false);
    // نفد وأُعيد طلبه ثم عاد في اليوم نفسه: التنبيه يُكتم بمنع
    // التكرار لكن الطلب يبقى — لا يُحذف مع الكتم.
    toggleWaitlistProduct("p-1");
    expect(checkRestocked({ id: "p-1", name: "بطاطا", stock: 5 })).toBe(false);
    expect(isOnWaitlist("p-1")).toBe(true);
    expect(loadNotifications()).toHaveLength(1);
  });

  it("reopen alert muted by dedup keeps the open-alert request", () => {
    addNotification({ kind: "reopened", title: "فتح دكان أبو أحمد", body: "x" });
    toggleOpenAlert("s-1");
    const open = [{ id: "s-1", name: "دكان أبو أحمد", temp_closed: false, closed_until: null }];
    expect(checkReopenedShops(open)).toBe(0);
    expect(loadOpenAlerts()).toEqual(["s-1"]);
  });
});

describe("v1.5.17 — debt phone +963 trunk zero (Konan 2026-12-16)", () => {
  it("intlPhone drops the zero after 963 in both forms", () => {
    expect(intlPhone("+963 0944 000 001")).toBe("963944000001");
    expect(intlPhone("009630944000001")).toBe("963944000001");
    expect(intlPhone("0944000001")).toBe("963944000001");
    expect(intlPhone("+963944000001")).toBe("963944000001");
  });

  it("validateCustomer stores the same number for both forms", () => {
    expect(validateCustomer("زبون", "+963 0944 000 001").phone).toBe("963944000001");
    expect(validateCustomer("زبون", "0944000001").phone).toBe("963944000001");
  });
});

describe("v1.5.17 — bookings restore merges only the target (Konan 2026-12-16)", () => {
  const booking = (id: string, status: LocalBooking["status"]): LocalBooking =>
    ({ id, status }) as LocalBooking;

  it("concurrent change to another booking survives the restore", () => {
    const snapshot = [booking("a", "pending"), booking("b", "pending")];
    // أثناء انتظار الخادم: أُضيف حجز c وتغيّرت حالة b.
    const current = [booking("a", "cancelled"), booking("b", "confirmed"), booking("c", "pending")];
    const restored = restoreLocalBooking(current, snapshot, "a");
    expect(restored.map((x) => [x.id, x.status])).toEqual([
      ["a", "pending"],
      ["b", "confirmed"],
      ["c", "pending"],
    ]);
  });

  it("server-row restore likewise touches one row only", () => {
    const row = (id: string, status: string) => ({ id, status }) as ServerBookingRow;
    const snapshot = [row("srv-a", "pending"), row("srv-b", "pending")];
    const current = [row("srv-a", "cancelled"), row("srv-b", "confirmed"), row("srv-c", "pending")];
    const restored = restoreServerBookingRow(current, snapshot, "srv-a");
    expect(restored.map((x) => [x.id, x.status])).toEqual([
      ["srv-a", "pending"],
      ["srv-b", "confirmed"],
      ["srv-c", "pending"],
    ]);
  });
});

describe("v1.5.17 — consumed error is not re-recorded (Konan 2026-12-16)", () => {
  it("two consecutive errors each surface once", () => {
    // بلا تجسس على console.error: الغلاف نفسه هو موضوع الاختبار.
    const first = new Error("first");
    console.error(first);
    expect(consumeLastCapturedError()).toBe(first);
    // طباعة المستهلَك كما يفعل server.ts: لا إعادة تسجيل.
    logErrorWithoutRecording(first);
    expect(consumeLastCapturedError()).toBeUndefined();
    const second = new Error("second");
    console.error(second);
    expect(consumeLastCapturedError()).toBe(second);
    expect(consumeLastCapturedError()).toBeUndefined();
  });
});

describe("v1.5.17 — debt ledger migration keeps legacy key on failed write", () => {
  const scope = { userId: "user-a", shopId: "shop-1" };

  it("failed scoped write does not delete the legacy ledger", () => {
    const doc = addCustomer(emptyDebtsDoc(), "قديم", "963955000001").doc;
    saveDebts(doc); // legacy key
    const realSet = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key.includes("debts:user-a")) throw new Error("quota");
      return realSet.call(this, key, value);
    });
    try {
      expect(loadDebts(scope).customers).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
    // الأصل باقٍ لأن الكتابة المربوطة فشلت.
    expect(localStorage.getItem("abu-jrin-debts")).not.toBeNull();
    // وبعد زوال الفشل تتم الهجرة ويُحذف القديم.
    expect(loadDebts(scope).customers).toHaveLength(1);
    expect(localStorage.getItem("abu-jrin-debts")).toBeNull();
    expect(loadDebts(scope).customers).toHaveLength(1);
  });
});

describe("v1.5.17 — comfortable view switches immediately (Konan 2026-12-16)", () => {
  it("hook follows the toggle event without a page reload", () => {
    const { result } = renderHook(() => useComfortableView());
    expect(result.current).toBe(false);
    act(() => setComfortableView(true));
    expect(result.current).toBe(true);
    act(() => setComfortableView(false));
    expect(result.current).toBe(false);
  });
});
