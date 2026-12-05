import { beforeEach, describe, expect, it } from "vitest";
import {
  bookingFreshStockError, cheapestToday, isRebookGone,
  type Offer,
} from "@/lib/market";
import { loadBookings, newRebookBooking, saveBooking } from "@/lib/local";

// v1.5.12 — اختبارات الرموز الجديدة في هذا الإصدار (N1، 118، 119، O3).
// تعيش معاً في ملف واحد قصداً: كلها تستورد رموزاً لا توجد قبل
// v1.5.12، فطورها الأحمر (على الكود القديم) فشلُ تجميع الملف كله —
// متوقَّع وموثَّق في BUILD-1.5.12.md. أما اختبارات O1 و120 (رموز
// قائمة أصلاً) فتعيش في local-features.test.ts بفشل حبيبي.

beforeEach(() => {
  localStorage.clear();
});

describe("v1.5.12 N1: rebook button must respect the availability flag", () => {
  it("an available offer is not gone", () => {
    expect(isRebookGone({ stock: 5 })).toBe(false);
    expect(isRebookGone({ stock: 5, is_available: true })).toBe(false);
  });

  it("zero stock is gone", () => {
    expect(isRebookGone({ stock: 0 })).toBe(true);
  });

  it("a flag-off product WITH stock is gone (the N1 case: the old code only looked at stock)", () => {
    expect(isRebookGone({ stock: 5, is_available: false })).toBe(true);
  });

  it("no offer at all is not gone (the page shows its own message for that case)", () => {
    expect(isRebookGone(undefined)).toBe(false);
  });
});

describe("v1.5.12 (119): fresh stock is re-read at booking time", () => {
  it("offline (no fresh read) falls back to the cached check — no error", () => {
    expect(bookingFreshStockError(undefined, 2, "كغ")).toBeNull();
  });

  it("a deleted product (fresh read is null) is refused", () => {
    expect(bookingFreshStockError(null, 2, "كغ")).toContain("غير متاح");
  });

  it("a flag-off product is refused as out of stock even with stock", () => {
    expect(bookingFreshStockError({ stock: 5, is_available: false }, 2, "كغ")).toContain("نافد");
  });

  it("zero fresh stock is refused", () => {
    expect(bookingFreshStockError({ stock: 0 }, 2, "كغ")).toContain("نافد");
  });

  it("a quantity above the FRESH stock is refused with the fresh number (stale cache said 5)", () => {
    expect(bookingFreshStockError({ stock: 1 }, 2, "كغ")).toContain("1");
  });

  it("a quantity within the fresh stock passes", () => {
    expect(bookingFreshStockError({ stock: 5 }, 2, "كغ")).toBeNull();
    expect(bookingFreshStockError({ stock: 5, is_available: true }, 2, "كغ")).toBeNull();
  });

  it("an invalid quantity is still refused even with fresh stock", () => {
    expect(bookingFreshStockError({ stock: 5 }, 0, "كغ")).toContain("أكبر من صفر");
    // الحد الأقصى (100) يُفحص بعد حد المخزون في bookingQtyError،
    // فكمية 101 مع مخزون 5 تُرفض بحد المخزون؛ ومع مخزون 200 تصل للحد الأقصى.
    expect(bookingFreshStockError({ stock: 5 }, 101, "كغ")).toContain("5");
    expect(bookingFreshStockError({ stock: 200 }, 101, "كغ")).toContain("100");
  });
});

describe("v1.5.12 (118): rebook builds a NEW registered booking", () => {
  const base = {
    productId: "p-1",
    productName: "بطاطا",
    shopId: "s-1",
    shopName: "دكان أبو أحمد",
    qty: 2,
    unit: "كغ",
    pickupTime: "غداً صباحاً",
  };

  it("the new booking copies product/shop/qty/pickup but is pending with a fresh pickup timestamp", () => {
    const old = saveBooking({ ...base, pickupAt: 1000, status: "picked_up" });
    const next = newRebookBooking(loadBookings()[0]!);
    expect(next.productId).toBe("p-1");
    expect(next.productName).toBe("بطاطا");
    expect(next.shopId).toBe("s-1");
    expect(next.shopName).toBe("دكان أبو أحمد");
    expect(next.qty).toBe(2);
    expect(next.unit).toBe("كغ");
    expect(next.pickupTime).toBe("غداً صباحاً");
    expect(next.status).toBe("pending");
    // الطابع أُعيد حسابه من التسمية لحظة إعادة الحجز، لا الطابع القديم.
    expect(typeof next.pickupAt).toBe("number");
    expect(next.pickupAt!).toBeGreaterThan(1000);
    // مفتاح عدم تكرار جديد: الحفظ يمنحه id/clientKey جديدين،
    // فلا يندمج مع الحجز القديم ولا يكتبه فوقه أبداً.
    const saved = saveBooking(next);
    expect(saved.id).not.toBe(old.id);
    expect(saved.clientKey).not.toBe(old.clientKey);
  });

  it("an unparseable pickup label keeps the old timestamp instead of nulling it", () => {
    saveBooking({ ...base, pickupTime: "وقت غريب", pickupAt: 5000, status: "confirmed" });
    const next = newRebookBooking(loadBookings()[0]!);
    expect(next.pickupTime).toBe("وقت غريب");
    expect(next.pickupAt).toBe(5000);
    expect(next.status).toBe("pending");
  });
});

describe("v1.5.12 O3: cheapestToday groups by normalized name", () => {
  const shop = {
    id: "s", owner_id: null, name: "x", owner_name: "x", phone: "963944000001",
    address: "", lat: null, lng: null, open_time: "08:00", close_time: "20:00",
    status: "approved" as const,
  };
  const offer = (id: string, name: string, price: number, stock = 5): Offer => ({
    id, shop_id: "s", name, category: "خضار", unit: "كغ", price_syp: price,
    price_usd: 0, stock, photo_url: null, visible: true, shop,
  });

  it("«بطاطا» and «بطاطا » (trailing space) and «بطَاطا» (diacritic) are one cheapest card", () => {
    const rows = cheapestToday([
      offer("a", "بطاطا", 8000),
      offer("b", "بطاطا ", 7000),
      offer("c", "بطَاطا", 7500),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("b");
  });

  it("different alef forms are one card too, and different products stay separate", () => {
    const rows = cheapestToday([
      offer("a", "أحمد", 8000),
      offer("b", "احمد", 7000),
      offer("c", "بصل", 6000),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.id).sort()).toEqual(["b", "c"]);
  });

  it("out-of-stock offers are still skipped", () => {
    const rows = cheapestToday([offer("a", "بطاطا", 5000, 0), offer("b", "بطاطا", 7000)]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("b");
  });
});
