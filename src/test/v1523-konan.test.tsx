import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

// عيوب كونان 2026-12-17 — جولة v1.5.23 (3،5،6،7،8؛ المساعد في ملف مستقل).
const auth = vi.hoisted(() => ({
  callback: null as ((e: string, s: { user: { id: string } } | null) => void) | null,
  getUser: vi.fn(),
  roles: { data: [] as { role: string }[] | null, error: null as { message: string } | null },
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: typeof auth.callback) => {
        auth.callback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
      getUser: auth.getUser,
    },
    from: () => ({ select: () => ({ eq: async () => auth.roles }) }),
    functions: { invoke: vi.fn() },
  },
}));

import {
  checkFollowedShopNewProducts,
  loadNotifications,
  loadSeenProductIds,
  persistDebts,
  toggleFollowShop,
} from "@/lib/local";
import { emptyDebtsDoc } from "@/lib/debts";
import { parseLatest } from "@/lib/updateCheck";
import { useAuth } from "@/lib/auth";
import { ProductImage } from "@/components/market/ProductImage";

beforeEach(() => {
  localStorage.clear();
  auth.roles = { data: [], error: null };
  auth.getUser.mockResolvedValue({ data: { user: { id: "admin-1" } }, error: null });
});
afterEach(() => vi.restoreAllMocks());

describe("v1.5.23 — muted new-product notification is not lost (Konan)", () => {
  it("second addition within 24h stays unseen and notifies after the window", () => {
    toggleFollowShop("s-1");
    const shop = { id: "s-1", name: "دكان أبو أحمد" };
    const first = [{ id: "p-1", name: "بطاطا", shop }];
    expect(checkFollowedShopNewProducts(first)).toBe(1);
    expect(loadSeenProductIds()).toContain("p-1");

    // إضافة ثانية خلال 24 ساعة: الإشعار يُكتم بالتكرار، فلا تُسجَّل
    // العروض مرئية وإلا ضاع الإشعار نهائياً.
    const second = [...first, { id: "p-2", name: "بندورة", shop }];
    expect(checkFollowedShopNewProducts(second)).toBe(0);
    expect(loadSeenProductIds()).not.toContain("p-2");
    expect(loadNotifications()).toHaveLength(1);

    // بعد مرور 24 ساعة يصل الإشعار عن المنتج الثاني.
    const realNow = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(realNow + 25 * 3600_000);
    expect(checkFollowedShopNewProducts(second)).toBe(1);
    expect(loadSeenProductIds()).toContain("p-2");
    expect(loadNotifications()).toHaveLength(2);
  });
});

describe("v1.5.23 — update APK url must match the tag and end .apk (Konan)", () => {
  const item = (tag: string, apkUrl: string) => ({ repo: "abu-jrin-market", tag, apkUrl, body: "" });
  it("rejects an apkUrl whose tag segment differs from tag", () => {
    const data = { apps: [item("v1.5.23", "https://github.com/Ali-awwww/abu-jrin-market/releases/download/v1.5.22/app-release.apk")] };
    expect(parseLatest(data)).toBeNull();
  });
  it("rejects a matching-tag url without .apk extension", () => {
    const data = { apps: [item("v1.5.23", "https://github.com/Ali-awwww/abu-jrin-market/releases/download/v1.5.23/app-release.zip")] };
    expect(parseLatest(data)).toBeNull();
  });
  it("accepts matching tag + .apk", () => {
    const data = { apps: [item("v1.5.23", "https://github.com/Ali-awwww/abu-jrin-market/releases/download/v1.5.23/app-release.apk")] };
    expect(parseLatest(data)?.tag).toBe("v1.5.23");
  });
});

describe("v1.5.23 — user_roles load failure is explicit with retry (Konan)", () => {
  it("rolesError is set (not silently non-admin) and retry recovers admin", async () => {
    auth.roles = { data: null, error: { message: "network" } };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });
    act(() => auth.callback?.("INITIAL_SESSION", { user: { id: "admin-1" } }));
    await waitFor(() => expect(result.current.rolesError).toBe(true));
    expect(result.current.isAdmin).toBe(false);

    auth.roles = { data: [{ role: "admin" }], error: null };
    await act(async () => { await result.current.retryRoles(); });
    await waitFor(() => expect(result.current.isAdmin).toBe(true));
    expect(result.current.rolesError).toBe(false);
  });
});

describe("v1.5.23 — data-saver image permission does not carry to next product (Konan)", () => {
  it("showing one image does not auto-load a different src", () => {
    localStorage.setItem("abu-jrin-data-saver", "1");
    const { rerender } = render(<ProductImage src="https://example.com/a.jpg" alt="أول" />);
    fireEvent.click(screen.getByRole("button", { name: /اضغط لعرض الصورة/ }));
    expect(screen.getByRole("img", { name: "أول" })).toBeInTheDocument();
    rerender(<ProductImage src="https://example.com/b.jpg" alt="ثانٍ" />);
    expect(screen.queryByRole("img", { name: "ثانٍ" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /اضغط لعرض الصورة/ })).toBeInTheDocument();
  });
});

describe("v1.5.23 — debts save reports write failure (Konan)", () => {
  it("persistDebts returns false when storage is full, true on success", () => {
    expect(persistDebts(emptyDebtsDoc())).toBe(true);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    expect(persistDebts(emptyDebtsDoc())).toBe(false);
  });
});
