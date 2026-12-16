import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { cheapestIds, sameNameOffers, type Offer } from "@/lib/market";
import { isOfficialApkUrl, parseLatest } from "@/lib/updateCheck";
import { OfferCard } from "@/components/market/OfferCard";

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Link: ({ to: _to, params: _params, search: _search, children, ...rest }: any) => <a {...rest}>{children}</a>,
  };
});
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({ insert: () => Promise.resolve({ error: null }) }) },
}));

// v1.5.19 — عيوب كونان: وحدة السعر مخفية مع الليرة عند غياب الدولار،
// مقارنة صفحة المنتج عبر الوحدات، ورابط تحديث APK يقبل http/أي مضيف.

const shop = (id: string) => ({
  id, owner_id: null, name: id, owner_name: id, phone: "963944000001",
  address: "", lat: null, lng: null, open_time: "08:00", close_time: "20:00",
  status: "approved" as const,
});
const offer = (id: string, unit: string, price: number, usd = 0): Offer => ({
  id, shop_id: "s1", name: "سكر", category: "مواد غذائية", unit,
  price_syp: price, price_usd: usd, stock: 5, photo_url: null, visible: true,
  shop: shop("s1"),
});

describe("v1.5.19 — OfferCard unit always shown (Konan)", () => {
  it("no USD price: SYP line still carries the unit", () => {
    render(<OfferCard offer={offer("a", "كغ", 9000, 0)} />);
    expect(screen.getByText(/\/ كغ/)).toBeTruthy();
  });
  it("with USD price: both lines carry the unit", () => {
    render(<OfferCard offer={offer("b", "كيس", 4000, 1.5)} />);
    expect(screen.getAllByText(/\/ كيس/).length).toBeGreaterThanOrEqual(2);
  });
});

describe("v1.5.19 — comparison bound to unit (Konan)", () => {
  const rows = [offer("bag", "كيس", 4000), offer("kg1", "كغ", 9000), offer("kg2", "كغ", 8500)];
  it("sameNameOffers with unit excludes other units", () => {
    expect(sameNameOffers(rows, "سكر", "كغ").map((o) => o.id)).toEqual(["kg2", "kg1"]);
  });
  it("cheapestIds badges cheapest of EACH unit", () => {
    expect([...cheapestIds(rows)].sort()).toEqual(["bag", "kg2"]);
  });
});

describe("v1.5.19 — official APK url guard (Konan)", () => {
  it("accepts only https github release download of this repo", () => {
    expect(isOfficialApkUrl("https://github.com/Ali-awwww/abu-jrin-market/releases/download/v1.5.19/app-release.apk")).toBe(true);
    expect(isOfficialApkUrl("http://github.com/Ali-awwww/abu-jrin-market/releases/download/v1.5.19/app-release.apk")).toBe(false);
    expect(isOfficialApkUrl("https://evil.example.com/Ali-awwww/abu-jrin-market/releases/download/v1.5.19/app-release.apk")).toBe(false);
    expect(isOfficialApkUrl("https://github.com/Ali-awwww/other/releases/download/v1/app.apk")).toBe(false);
  });
  it("parseLatest rejects a forged apkUrl", () => {
    const data = { latest: [{ repo: "abu-jrin-market", tag: "v9.9.9", apkUrl: "http://evil.example.com/x.apk", body: "" }] };
    expect(parseLatest(data)).toBeNull();
  });
});
