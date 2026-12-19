import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { cheapestIds, cheapestToday, searchOrFilter, type Offer } from "@/lib/market";

// عيب كونان 2026-12-17 21:02Z (عند cfd2b5dbea / v1.5.25):
// cheapestIds وcheapestToday تستثنيان النافد فقط ولا تستثنيان الدكان
// المغلق مؤقتاً، بخلاف nearestId. فشارة «الأرخص» في البحث وقسم
// «الأرخص اليوم» في الرئيسية قد يقدّمان منتج دكان مغلق مؤقتاً لا يمكن
// حجزه ويخفيان أرخص دكان مفتوح تالٍ. المطلوب: استثناء
// isShopTemporarilyClosed(o.shop) في الدالتين.
const offer = (id: string, price: number, overrides: Partial<Offer> = {}): Offer =>
  ({
    id,
    shop_id: `s-${id}`,
    name: "سكر",
    category: "مواد غذائية",
    description: null,
    unit: "كغ",
    price_syp: price,
    price_usd: 0,
    stock: 5,
    is_available: true,
    photo_url: null,
    visible: true,
    shop: {
      id: `s-${id}`,
      owner_id: null,
      name: `دكان ${id}`,
      owner_name: "صاحب",
      phone: "0944000001",
      address: "الشارع الرئيسي",
      lat: 36.0475,
      lng: 37.4508,
      open_time: "08:00",
      close_time: "20:00",
      status: "approved",
      temp_closed: false,
      closed_until: null,
    },
    ...overrides,
  }) as Offer;

const closedShop = (o: Offer): Offer => ({
  ...o,
  shop: {
    ...o.shop,
    temp_closed: true,
    closed_until: new Date(Date.now() + 24 * 3600_000).toISOString(),
  },
});

describe("v1.5.27 — cheapest excludes temporarily closed shops (Konan)", () => {
  it("cheapestIds: أرخص منتجين بنفس الاسم والوحدة في دكان مغلق مؤقتاً — الشارة للمفتوح", () => {
    const closedCheapest = closedShop(offer("closed", 5000));
    const openNext = offer("open", 6000);
    expect([...cheapestIds([closedCheapest, openNext])]).toEqual(["open"]);
  });

  it("cheapestToday: أرخص منتجين بنفس الاسم والوحدة في دكان مغلق مؤقتاً — القسم للمفتوح", () => {
    const closedCheapest = closedShop(offer("closed", 5000));
    const openNext = offer("open", 6000);
    expect(cheapestToday([closedCheapest, openNext]).map((o) => o.id)).toEqual(["open"]);
  });

  it("الكل في دكاكين مغلقة مؤقتاً: لا شارة ولا قسم", () => {
    const a = closedShop(offer("a", 5000));
    const b = closedShop(offer("b", 6000));
    expect(cheapestIds([a, b]).size).toBe(0);
    expect(cheapestToday([a, b])).toEqual([]);
  });

  it("دكان عاد من إغلاقه المؤقت (انقضى تاريخ العودة) يبقى مؤهلاً للأرخص", () => {
    const returned: Offer = {
      ...offer("returned", 5000),
      shop: {
        ...offer("returned", 5000).shop,
        temp_closed: true,
        closed_until: new Date(Date.now() - 3600_000).toISOString(),
      },
    };
    const openNext = offer("open", 6000);
    expect([...cheapestIds([returned, openNext])]).toEqual(["returned"]);
    expect(cheapestToday([returned, openNext]).map((o) => o.id)).toEqual(["returned"]);
  });

  // عيب كونان الثاني 2026-12-17 23:21Z (عند cfd2b5dbea نفسه، دُمج في
  // 1.5.27 قبل نشرها): بحث «(بطاطا)» أو «بطاطا,» كان يصير النمط
  // «% بطاطا %» فلا يطابق الاسم الدقيق «بطاطا»، وبحث «,» وحدها يعيد
  // سلسلة فارغة تمرَّر إلى .or(). المطلوب: قصّ النص المنظّف ودمج
  // مسافاته، وعدم استدعاء .or() إن فرغ بعد التنظيف.
  it("searchOrFilter: «(بطاطا)» و«بطاطا,» يطابقان الاسم الدقيق «بطاطا»", () => {
    const exact = searchOrFilter("بطاطا");
    expect(exact).toContain("name.ilike.%بطاطا%");
    expect(searchOrFilter("(بطاطا)")).toBe(exact);
    expect(searchOrFilter("بطاطا,")).toBe(exact);
    expect(searchOrFilter("بطاطا  حمراء")).toBe(searchOrFilter("بطاطا حمراء"));
  });

  it("searchOrFilter: بحث يفرغ بعد التنظيف يعيد سلسلة فارغة", () => {
    expect(searchOrFilter(",")).toBe("");
    expect(searchOrFilter("()")).toBe("");
  });

  it("version lock: package.json is 1.5.27 / versionCode 32", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.version).toBe("1.5.27");
    expect(pkg.versionCode).toBe(32);
  });
});
