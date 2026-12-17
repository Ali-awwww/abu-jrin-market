import { describe, expect, it } from "vitest";
import { nearestId, type Offer } from "@/lib/market";

// عيب كونان 2026-12-17 (v1.5.23): شارة «📍 الأقرب» كانت قد تذهب
// لمنتج نافد أو دكان مغلق مؤقتاً — nearestId تختار أقرب عرض بلا
// فحص isProductAvailable ولا isShopTemporarilyClosed، بينما
// cheapestIds تستثني النافد صراحة. المطلوب: الأقرب المتوفر فعلاً
// في دكان غير مغلق مؤقتاً، وإن استُثني الكل فلا شارة.
const FROM: [number, number] = [36.0475, 37.4508];

const offer = (id: string, lat: number, overrides: Partial<Offer> = {}): Offer =>
  ({
    id,
    shop_id: `s-${id}`,
    name: "بطاطا",
    category: "خضار",
    description: null,
    unit: "كغ",
    price_syp: 7000,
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
      lat,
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

describe("nearestId — الأقرب المتوفر فعلاً (v1.5.23)", () => {
  it("أقرب نافد بالمبدّل يليه متوفر أبعد: الشارة للمتوفر", () => {
    const outByToggle = offer("out-toggle", 36.0476, { is_available: false });
    const available = offer("available", 36.05);
    expect(nearestId([outByToggle, available], FROM)).toBe("available");
  });

  it("أقرب نافد بالكمية يليه متوفر أبعد: الشارة للمتوفر", () => {
    const outByStock = offer("out-stock", 36.0476, { stock: 0 });
    const available = offer("available", 36.05);
    expect(nearestId([outByStock, available], FROM)).toBe("available");
  });

  it("أقرب في دكان مغلق مؤقتاً يليه متوفر أبعد: الشارة للمتوفر", () => {
    const tempClosed = closedShop(offer("temp-closed", 36.0476));
    const available = offer("available", 36.05);
    expect(nearestId([tempClosed, available], FROM)).toBe("available");
  });

  it("نافد ومغلق مؤقتاً معاً قبل المتوفر الأبعد: الشارة للمتوفر", () => {
    const out = offer("out", 36.0476, { stock: 0 });
    const tempClosed = closedShop(offer("temp-closed", 36.048));
    const available = offer("available", 36.05);
    expect(nearestId([out, tempClosed, available], FROM)).toBe("available");
  });

  it("الكل مستثنى (نافد أو مغلق مؤقتاً): لا شارة", () => {
    const out = offer("out", 36.0476, { is_available: false });
    const tempClosed = closedShop(offer("temp-closed", 36.048));
    expect(nearestId([out, tempClosed], FROM)).toBeUndefined();
  });

  it("الأقرب المتوفر في دكان مفتوح يبقى صاحب الشارة", () => {
    const near = offer("near", 36.0476);
    const far = offer("far", 36.05);
    expect(nearestId([far, near], FROM)).toBe("near");
  });
});
