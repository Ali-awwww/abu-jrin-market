import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";

// روابط TanStack تُستبدل بوسم a عادي — الاختبارات عن المحتوى لا التوجيه.
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Link: ({ to: _to, params: _params, search: _search, children, ...rest }: any) => (
      <a {...rest}>{children}</a>
    ),
  };
});

import {
  availablePickupOptions, newestOffers, normalizeArabicSearch, pickMyShop, searchOrFilter,
  tempClosedDetail, tempClosedLabel, type Offer, type Shop,
} from "@/lib/market";
import { filterCustomers, type DebtCustomer } from "@/lib/debts";
import { firstNewsLine, shouldAutoCheck } from "@/lib/updateCheck";
import { addNotification, loadNotifications } from "@/lib/local";
import { renderErrorPage } from "@/lib/error-page";
import { trimAssistantHistory } from "@/lib/assistant";
import { copyTextToClipboard } from "@/lib/ui";
import { OpenBadge } from "@/components/market/OpenBadge";
import { OfferCard } from "@/components/market/OfferCard";
import { ProductImage } from "@/components/market/ProductImage";
import { MapErrorBoundary } from "@/components/market/MapBox";
import { locationErrorMessage } from "@/components/market/useLocation";
import { NotificationsSection } from "@/routes/account";

const shop = (over: Partial<Shop> = {}): Shop =>
  ({
    id: "s-1", owner_id: null, name: "دكان أبو أحمد", owner_name: "أبو أحمد",
    phone: "0944000001", address: "الشارع الرئيسي", lat: null, lng: null,
    open_time: "08:00", close_time: "20:00", status: "approved",
    temp_closed: false, closed_until: null, closed_message: null,
    created_at: "2026-01-01T00:00:00Z", ...over,
  }) as Shop;

const offer = (id: string, over: Partial<Offer> = {}): Offer =>
  ({
    id, shop_id: "s-1", name: "بطاطا", category: "خضار", description: null,
    unit: "كغ", price_syp: 7000, price_usd: 0, stock: 5, is_available: true,
    photo_url: null, visible: true, expiry_date: null,
    updated_at: "2026-12-19T00:00:00Z", shop: shop(), ...over,
  }) as Offer;

const tempClosedShop = shop({
  temp_closed: true,
  closed_until: new Date(Date.now() + 24 * 3600_000).toISOString(),
  closed_message: "سفر",
});

describe("v1.5.27 — شارة «مغلق مؤقتاً» لا تتكرر", () => {
  it("tempClosedDetail بلا بادئة، والتسمية الكاملة تبقى للمواضع المنفردة", () => {
    expect(tempClosedDetail(tempClosedShop)).not.toContain("مغلق مؤقتاً");
    expect(tempClosedDetail(tempClosedShop)).toContain("سفر");
    expect(tempClosedLabel(tempClosedShop)).toContain("مغلق مؤقتاً");
  });
  it("OpenBadge تعرض «مغلق مؤقتاً» مرة واحدة", () => {
    const { container } = render(<OpenBadge shop={tempClosedShop} />);
    expect(container.textContent?.match(/مغلق مؤقتاً/g)).toHaveLength(1);
  });
  it("VillageMap لا يكررها في نافذة الدبوس", () => {
    const src = readFileSync("src/components/market/VillageMap.tsx", "utf8");
    expect(src).not.toContain("مغلق مؤقتاً — ${tempClosedLabel");
  });
});

describe("v1.5.27 — تطبيع عربي للبحث", () => {
  it("normalizeArabicSearch يوحد الهمزة والتاء المربوطة والألف المقصورة", () => {
    expect(normalizeArabicSearch("إسمنت")).toBe(normalizeArabicSearch("اسمنت"));
    expect(normalizeArabicSearch("مدرسة")).toBe(normalizeArabicSearch("مدرسه"));
    expect(normalizeArabicSearch("موسى")).toBe(normalizeArabicSearch("موسي"));
  });
  it("searchOrFilter: «اسمنت» يطابق «إسمنت» والعكس", () => {
    expect(searchOrFilter("اسمنت")).toContain("إسمنت");
    expect(searchOrFilter("إسمنت")).toContain("اسمنت");
  });
  it("بحث زبائن دفتر الديون بلا حساسية همزة/تاء مربوطة", () => {
    const customers = [
      { id: "1", name: "إبراهيم الحلبي", phone: "0944000001" },
      { id: "2", name: "فاطمة الزهراء", phone: "0944000002" },
    ] as DebtCustomer[];
    expect(filterCustomers(customers, "ابراهيم").map((c) => c.id)).toEqual(["1"]);
    expect(filterCustomers(customers, "فاطمه").map((c) => c.id)).toEqual(["2"]);
  });
});

describe("v1.5.27 — تحديثات وتنبيهات بطابع مستقبلي وقص إيموجي", () => {
  it("firstNewsLine لا ينتهي بنصف إيموجي", () => {
    const line = "أ".repeat(89) + "🧺" + "ب".repeat(20);
    const out = firstNewsLine(line);
    expect(out.endsWith("…")).toBe(true);
    expect(out).not.toContain("�");
    // الإيموجي كامل لا نصفه: 90 نقطة ترميز وآخرها الإيموجي نفسه.
    const body = out.slice(0, -1);
    expect([...body]).toHaveLength(90);
    expect(body.endsWith("🧺")).toBe(true);
  });
  it("shouldAutoCheck: طابع مستقبلي مستحق، وقبل ساعة لا", () => {
    localStorage.setItem("abu-jrin-market:last-update-check", String(Date.now() + 365 * 24 * 3600_000));
    expect(shouldAutoCheck()).toBe(true);
    localStorage.setItem("abu-jrin-market:last-update-check", String(Date.now() - 3600_000));
    expect(shouldAutoCheck()).toBe(false);
  });
  it("منع تكرار التنبيهات لا يكبت بطابع مستقبلي", () => {
    localStorage.setItem("abu-jrin-notifications", JSON.stringify([{
      id: "x", kind: "restocked", title: "عاد «سكر» للتوفر", body: "ب",
      at: Date.now() + 30 * 24 * 3600_000, read: false,
    }]));
    const created = addNotification({ kind: "restocked", title: "عاد «سكر» للتوفر", body: "ب" });
    expect(created).not.toBeNull();
    expect(loadNotifications().length).toBe(2);
    // والتكرار الحقيقي خلال 24 ساعة ما زال مكبوتاً
    expect(addNotification({ kind: "restocked", title: "عاد «سكر» للتوفر", body: "ب" })).toBeNull();
  });
});

describe("v1.5.27 — إخفاء الهاتف و«وصل حديثاً»", () => {
  it.each([
    ["منتهٍ", offer("a", { expiry_date: "2020-01-01" })],
    ["نافد", offer("b", { stock: 0 })],
    ["مغلق مؤقتاً", offer("c", { shop: tempClosedShop })],
  ])("OfferCard يخفي رقم الهاتف عند %s", (_label, o) => {
    const { container } = render(<OfferCard offer={o} distance={null} />);
    expect(container.textContent).not.toContain("0944000001");
  });
  it("الهاتف ظاهر للمتوفر المفتوح", () => {
    const { container } = render(<OfferCard offer={offer("d")} distance={null} />);
    expect(container.textContent).toContain("0944000001");
  });
  it("newestOffers يستثني النافد والمغلق مؤقتاً قبل القص لستة", () => {
    const mk = (id: string, day: number, over: Partial<Offer> = {}) =>
      offer(id, { updated_at: `2026-12-${String(day).padStart(2, "0")}T00:00:00Z`, ...over });
    const list = [
      mk("out-newest", 19, { stock: 0 }),
      mk("closed", 18, { shop: tempClosedShop }),
      mk("a", 17), mk("b", 16), mk("c", 15), mk("d", 14), mk("e", 13), mk("f", 12), mk("g", 11),
    ];
    expect(newestOffers(list).map((o) => o.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });
});

describe("v1.5.27 — خيارات استلام ليلية وموقع وصفحة خطأ", () => {
  it("23:30 دمشق: لا «اليوم بعد ساعة/ساعتين»", () => {
    // 2026-12-19T20:30Z = 23:30 في دمشق (UTC+3)
    const opts = availablePickupOptions(Date.UTC(2026, 11, 19, 20, 30));
    expect(opts).not.toContain("اليوم بعد ساعة");
    expect(opts).not.toContain("اليوم بعد ساعتين");
  });
  it("22:30 دمشق: «بعد ساعة» تبقى و«بعد ساعتين» تخفى", () => {
    const opts = availablePickupOptions(Date.UTC(2026, 11, 19, 19, 30));
    expect(opts).toContain("اليوم بعد ساعة");
    expect(opts).not.toContain("اليوم بعد ساعتين");
  });
  it("رسالة خطأ الموقع تميز الرفض عن المهلة والتعذر", () => {
    expect(locationErrorMessage(1, false)).toContain("لم يُسمح");
    expect(locationErrorMessage(3, false)).not.toContain("لم يُسمح");
    expect(locationErrorMessage(2, false)).not.toContain("لم يُسمح");
    expect(locationErrorMessage(3, true)).toContain("آخر موقع");
  });
  it("صفحة خطأ 500 عربية RTL", () => {
    const html = renderErrorPage();
    expect(html).toContain('lang="ar"');
    expect(html).toContain('dir="rtl"');
    expect(html).not.toContain("This page didn't load");
  });
});

describe("v1.5.27 — مساعد: تاريخ مقصوص ونسخ صادق", () => {
  it("trimAssistantHistory: آخر 10 رسائل وبسقف حروف", () => {
    const history = Array.from({ length: 40 }, (_, i) => ({
      role: (i % 2 ? "assistant" : "user") as "user" | "assistant",
      content: "س".repeat(5000),
    }));
    const trimmed = trimAssistantHistory(history);
    expect(trimmed.length).toBeLessThanOrEqual(10);
    expect(JSON.stringify(trimmed).length).toBeLessThan(20_000);
    expect(trimmed.at(-1)?.content.length).toBeLessThanOrEqual(1000);
  });
  it("copyTextToClipboard يرجع false عند غياب الحافظة والبديل", async () => {
    const original = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    document.execCommand = vi.fn(() => false);
    await expect(copyTextToClipboard("كشف")).resolves.toBe(false);
    Object.defineProperty(navigator, "clipboard", { value: original, configurable: true });
  });
});

describe("v1.5.27 — صورة منتهية الرابط وخريطة وتنبيهات", () => {
  it("ProductImage عند خطأ التحميل يعرض بديلاً لا صورة مكسورة", () => {
    render(<ProductImage src="https://example.com/expired.jpg" alt="سكر" />);
    fireEvent.error(screen.getByAltText("سكر"));
    expect(screen.queryByAltText("سكر")).toBeNull();
    expect(screen.getByText("🧺")).toBeTruthy();
  });
  it("MapErrorBoundary يبقي بقية الصفحة ويعرض إعادة محاولة", () => {
    const Boom = () => { throw new Error("chunk failed"); };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <div>
        <p>عروض السوق</p>
        <MapErrorBoundary><Boom /></MapErrorBoundary>
      </div>,
    );
    expect(screen.getByText("عروض السوق")).toBeTruthy();
    expect(screen.getByText(/تعذّر تحميل الخريطة/)).toBeTruthy();
    spy.mockRestore();
  });
  it("تنبيهات بعد العاشر تصل بزر «عرض المزيد»", () => {
    const notes = Array.from({ length: 15 }, (_, i) => ({
      id: `n${i}`, kind: "restocked", title: `تنبيه ${i + 1}`, body: "ب",
      at: Date.now() - i * 1000, read: false,
    }));
    localStorage.setItem("abu-jrin-notifications", JSON.stringify(notes));
    render(<NotificationsSection />);
    expect(screen.queryByText("تنبيه 15")).toBeNull();
    fireEvent.click(screen.getByText(/عرض المزيد/));
    expect(screen.getByText("تنبيه 15")).toBeTruthy();
  });
});

describe("v1.5.27 — دكانان لنفس المالك: اختيار حتمي", () => {
  it("pickMyShop يفضل المعتمد ثم الأقدم", () => {
    const pendingOld = shop({ id: "p", status: "pending", created_at: "2026-01-01T00:00:00Z" });
    const approvedNew = shop({ id: "a", status: "approved", created_at: "2026-02-01T00:00:00Z" });
    expect(pickMyShop([pendingOld, approvedNew])?.id).toBe("a");
    const approvedOld = shop({ id: "a0", status: "approved", created_at: "2025-12-01T00:00:00Z" });
    expect(pickMyShop([approvedNew, approvedOld])?.id).toBe("a0");
    expect(pickMyShop([])).toBeNull();
  });
});

describe("v1.5.27 — سير عمل وحوار وترحيلات (نص المصدر)", () => {
  it("Publish release بلا || true", () => {
    const yml = readFileSync(".github/workflows/android-apk.yml", "utf8");
    expect(yml).not.toContain("|| true");
    expect(yml).not.toContain("upload-artifact");
  });
  it("ترويسة الحوار والورقة text-start لا text-left", () => {
    for (const f of ["src/components/ui/alert-dialog.tsx", "src/components/ui/sheet.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src).toContain("sm:text-start");
      expect(src).not.toContain("sm:text-left");
    }
  });
  it("ترحيل إعادة جدولة المؤكد وترحيل فرادة المالك موجودان", () => {
    const booking = readFileSync("drizzle/migrations/0015_booking_reschedule_confirmed.sql", "utf8");
    expect(booking).toContain("confirmed");
    expect(booking).toContain("pending");
    const owner = readFileSync("drizzle/migrations/0016_shop_owner_unique.sql", "utf8");
    expect(owner.toLowerCase()).toContain("unique");
    expect(owner).toContain("owner_id");
  });
  it("version lock: package.json is 1.5.27 / versionCode 32", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string; versionCode: number };
    expect(pkg.version).toBe("1.5.27");
    expect(pkg.versionCode).toBe(32);
  });
});

beforeEach(() => {
  localStorage.clear();
});
