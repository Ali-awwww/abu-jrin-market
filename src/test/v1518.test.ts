import { describe, expect, it } from "vitest";
import { cheapestToday, type Offer } from "@/lib/market";

// v1.5.18 — عيب كونان: «الأرخص اليوم» كان يقارن السعر المطلق دون
// الوحدة. السعر لكل وحدة (كغ/قطعة/ربطة/لتر/علبة/كيس)، فسكر بسعر
// كيس كامل أرخص رقمياً من سعر الكغ عند دكان آخر كان يُقدَّم «الأرخص»
// ويُخفى الآخر. التجميع الآن بالاسم المطبَّع + الوحدة: أرخص كل وحدة
// يظهر، ولا تبتلع وحدةٌ أخرى.

const shop = (id: string) => ({
  id, owner_id: null, name: id, owner_name: id, phone: "963944000001",
  address: "", lat: null, lng: null, open_time: "08:00", close_time: "20:00",
  status: "approved" as const,
});

const offer = (id: string, shopId: string, name: string, unit: string, price: number, stock = 5): Offer => ({
  id, shop_id: shopId, name, category: "مواد غذائية", unit, price_syp: price,
  price_usd: 0, stock, photo_url: null, visible: true, shop: shop(shopId),
});

describe("v1.5.18 — cheapestToday groups by normalized name + unit (Konan)", () => {
  it("same product in two units: cheapest of EACH unit shows, neither swallows the other", () => {
    // الكيس أرخص رقمياً من الكغ — بالتجميع القديم بالاسم وحده كان
    // يظهر الكيس فقط ويختفي أرخص الكغ.
    const rows = cheapestToday([
      offer("bag-a", "shop-a", "سكر", "كيس", 4000),
      offer("kg-b", "shop-b", "سكر", "كغ", 9000),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.id).sort()).toEqual(["bag-a", "kg-b"]);
    expect(rows.map((r) => r.unit).sort()).toEqual(["كغ", "كيس"].sort());
  });

  it("within the same unit the cheapest across shops still wins", () => {
    const rows = cheapestToday([
      offer("kg-a", "shop-a", "سكر", "كغ", 9500),
      offer("kg-b", "shop-b", "سكر", "كغ", 9000),
      offer("bag-a", "shop-a", "سكر", "كيس", 4000),
      offer("bag-b", "shop-b", "سكر", "كيس", 4500),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.id).sort()).toEqual(["bag-a", "kg-b"]);
  });

  it("normalized name variants in the same unit stay one card; a different unit stays separate", () => {
    const rows = cheapestToday([
      offer("a", "shop-a", "حليب", "لتر", 6000),
      offer("b", "shop-b", "حليب ", "لتر", 5500),
      offer("c", "shop-c", "حليب", "علبة", 3000),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.id).sort()).toEqual(["b", "c"]);
  });

  it("out-of-stock offers are still skipped per unit", () => {
    const rows = cheapestToday([
      offer("bag-a", "shop-a", "سكر", "كيس", 4000, 0),
      offer("kg-b", "shop-b", "سكر", "كغ", 9000),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("kg-b");
  });
});
