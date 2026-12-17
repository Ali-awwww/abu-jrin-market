// اختبارات v1.5.25 — عيب كونان 2026-12-17 20:27: إعادة حجز بعد
// 18:00 دمشق لحجز «اليوم قبل المغرب» كانت تنسخ التسمية كما هي
// (الواجهة وواتساب) بينما pickupTimeToMs يدوّر pickupAt إلى مغرب
// الغد، فيرى المالك «اليوم» والموعد المخزّن غداً. معيار القبول:
// إعادة الحجز بعد 18:00 لا تنتج تسمية «اليوم قبل المغرب» مع
// pickupAt في الغد — التسمية تطابق الموعد المخزّن في الواجهة
// ورسالة واتساب معاً.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { bookingLink, pickupTimeToMs } from "@/lib/market";
import { loadBookings, newRebookBooking, saveBooking } from "@/lib/local";

const base = {
  productId: "p-1",
  productName: "بطاطا",
  shopId: "s-1",
  shopName: "دكان أبو أحمد",
  qty: 2,
  unit: "كغ",
  status: "picked_up" as const,
};

// 20:00 دمشق 3 كانون الأول 2026 = 17:00 UTC؛ مغرب الغد 18:00 دمشق
// 4 كانون الأول = 15:00 UTC.
const EVENING = new Date("2026-12-03T17:00:00Z").getTime();
const TOMORROW_MAGHRIB = new Date("2026-12-04T15:00:00Z").getTime();
// 13:00 دمشق = 10:00 UTC؛ مغرب اليوم 15:00 UTC.
const MIDDAY = new Date("2026-12-03T10:00:00Z").getTime();
const TODAY_MAGHRIB = new Date("2026-12-03T15:00:00Z").getTime();

beforeEach(() => {
  localStorage.clear();
});

describe("v1.5.25 — rebook after 18:00 Damascus: label matches stored pickupAt (Konan)", () => {
  it("acceptance: «اليوم قبل المغرب» rebooked in the evening becomes «غداً قبل المغرب» with tomorrow's maghrib", () => {
    saveBooking({ ...base, pickupTime: "اليوم قبل المغرب", pickupAt: TODAY_MAGHRIB });
    const next = newRebookBooking(loadBookings()[0]!, EVENING);
    expect(next.pickupAt).toBe(TOMORROW_MAGHRIB);
    expect(next.pickupTime).toBe("غداً قبل المغرب");
    expect(next.pickupTime).not.toBe("اليوم قبل المغرب");
  });

  it("WhatsApp message carries the corrected label, never the expired one", () => {
    saveBooking({ ...base, pickupTime: "اليوم قبل المغرب", pickupAt: TODAY_MAGHRIB });
    const next = newRebookBooking(loadBookings()[0]!, EVENING);
    const text = decodeURIComponent(bookingLink("0944000001", next.productName, next.unit, next.qty, next.pickupTime));
    expect(text).toContain("غداً قبل المغرب");
    expect(text).not.toContain("اليوم قبل المغرب");
  });

  it("at exactly 18:00 Damascus the label is already corrected", () => {
    saveBooking({ ...base, pickupTime: "اليوم قبل المغرب", pickupAt: TODAY_MAGHRIB });
    const next = newRebookBooking(loadBookings()[0]!, TODAY_MAGHRIB);
    expect(next.pickupTime).toBe("غداً قبل المغرب");
    expect(next.pickupAt).toBe(TOMORROW_MAGHRIB);
  });

  it("before maghrib the label and today's maghrib are kept as-is", () => {
    saveBooking({ ...base, pickupTime: "اليوم قبل المغرب", pickupAt: 1000 });
    const next = newRebookBooking(loadBookings()[0]!, MIDDAY);
    expect(next.pickupTime).toBe("اليوم قبل المغرب");
    expect(next.pickupAt).toBe(TODAY_MAGHRIB);
  });

  it("«غداً قبل المغرب» parses to tomorrow 18:00 Damascus at any hour, so re-rebooking stays honest", () => {
    expect(pickupTimeToMs("غداً قبل المغرب", EVENING)).toBe(TOMORROW_MAGHRIB);
    expect(pickupTimeToMs("غداً قبل المغرب", MIDDAY)).toBe(TOMORROW_MAGHRIB);
    saveBooking({ ...base, pickupTime: "غداً قبل المغرب", pickupAt: 1000 });
    const next = newRebookBooking(loadBookings()[0]!, EVENING);
    expect(next.pickupTime).toBe("غداً قبل المغرب");
    expect(next.pickupAt).toBe(TOMORROW_MAGHRIB);
  });

  it("other labels are untouched in the evening", () => {
    saveBooking({ ...base, pickupTime: "غداً صباحاً", pickupAt: 1000 });
    const morning = newRebookBooking(loadBookings()[0]!, EVENING);
    expect(morning.pickupTime).toBe("غداً صباحاً");
    expect(morning.pickupAt).toBe(new Date("2026-12-04T06:00:00Z").getTime());
    localStorage.clear();
    saveBooking({ ...base, pickupTime: "اليوم بعد ساعة", pickupAt: 1000 });
    const hour = newRebookBooking(loadBookings()[0]!, EVENING);
    expect(hour.pickupTime).toBe("اليوم بعد ساعة");
    expect(hour.pickupAt).toBe(EVENING + 3600_000);
  });

  it("bookings page sends the NEW booking's label to WhatsApp, not the old booking's", () => {
    const src = readFileSync(join(process.cwd(), "src/routes/bookings.tsx"), "utf8");
    expect(src).toContain("bookingLink(shop!.phone, offer!.name, offer!.unit, b.qty, local.pickupTime)");
    expect(src).not.toContain("bookingLink(shop!.phone, offer!.name, offer!.unit, b.qty, b.pickupTime)");
  });
});
