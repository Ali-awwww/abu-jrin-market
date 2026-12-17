import { describe, expect, it } from "vitest";
import { arabicPlural, availablePickupOptions, bookingLink, bookingQtyError, cacheAgeLabel, CATEGORIES, canRenewProduct, categoryByName, categoryDescription, cheapestId, CLOSED_MESSAGE_MAX_LENGTH, escapeHtml, escapeLike, intlPhone, isExpiringSoon, isProductAvailable, isProductExpired, isShopTemporarilyClosed, isValidAnnouncement, isValidClosedMessage, isValidExpiryDate, isOpenAt, isPhotoReminderDue, isPhotoReminderSnoozed, isValidTimeHHMM, loadOffersCache, markProductRenewed, MAX_BOOKING_QTY, parseStrictDateYYYYMMDD, pickupTimeToMs, rebookError, renewServerBlockedUntil, renewWaitLabel, sameNameOffers, saveOffersCache, searchOrFilter, shouldShowPhotoReminder, snoozePhotoReminder, sortOffers, tempClosedLabel, whatsappLink, type Offer } from "@/lib/market";

const shop = { id: "s", owner_id: null, name: "x", owner_name: "x", phone: "963944000001", address: "", lat: null, lng: null, open_time: "08:00", close_time: "20:00", status: "approved" as const };

const offer = (id: string, price: number, stock = 5): Offer => ({ id, shop_id: "s", name: "بطاطا", category: "خضار", unit: "كغ", price_syp: price, price_usd: 0, stock, photo_url: null, visible: true, shop });

describe("market rules", () => {
  it("shop is open inside working hours and closed outside", () => {
    expect(isOpenAt("08:00", "20:00", 9 * 60)).toBe(true);
    expect(isOpenAt("08:00", "20:00", 21 * 60)).toBe(false);
  });
  it("shop hours allow overnight ranges and 24-hour opening", () => {
    // إغلاق بعد منتصف الليل: مفتوح 20:00–02:00
    expect(isOpenAt("20:00", "02:00", 23 * 60)).toBe(true);
    expect(isOpenAt("20:00", "02:00", 1 * 60)).toBe(true);
    expect(isOpenAt("20:00", "02:00", 12 * 60)).toBe(false);
    // فتح = إغلاق: مفتوح 24 ساعة
    expect(isOpenAt("08:00", "08:00", 3 * 60)).toBe(true);
  });
  it("working-hours input accepts HH:MM only", () => {
    expect(isValidTimeHHMM("08:00")).toBe(true);
    expect(isValidTimeHHMM("23:59")).toBe(true);
    expect(isValidTimeHHMM("00:00")).toBe(true);
    expect(isValidTimeHHMM("24:00")).toBe(false);
    expect(isValidTimeHHMM("8:00")).toBe(false);
    expect(isValidTimeHHMM("08:60")).toBe(false);
    expect(isValidTimeHHMM("")).toBe(false);
    expect(isValidTimeHHMM("08:00:00")).toBe(false);
  });
  it("cheapest skips out-of-stock offers", () => {
    expect(cheapestId([offer("a", 7000, 0), offer("b", 8000), offer("c", 7500)])).toBe("c");
  });
  it("whatsapp message asks to reserve 2 kg for pickup", () => {
    expect(decodeURIComponent(whatsappLink("0944000001", "بطاطا", "كغ"))).toContain("أريد 2 كغ بطاطا");
    expect(whatsappLink("0944000001", "بطاطا", "كغ")).toMatch(/^https:\/\/wa\.me\/963944000001/);
  });
  it("new categories exist with descriptions", () => {
    const byName = new Map(CATEGORIES.map((c) => [c.name, c]));
    expect(byName.get("أدوات بناء")?.description).toBe("أدوات ومواد البناء، مثل الإسمنت والحديد والأدوات اليدوية");
    expect(byName.get("أدوات بناء")?.icon).toBe("🧱");
    expect(byName.get("أدوات منزلية")?.description).toBe("أدوات المطبخ والبيت والأواني والأدوات المنزلية");
    expect(byName.get("أخرى")?.description).toContain("لا ينتمي إلى التصنيفات السابقة");
    expect(byName.get("أخرى")).toBe(CATEGORIES[CATEGORIES.length - 1]);
    for (const c of CATEGORIES) expect(c.description.length).toBeGreaterThan(0);
    expect(categoryByName("أدوات بناء")?.icon).toBe("🧱");
    expect(categoryDescription("أدوات منزلية")).toContain("المطبخ");
    expect(categoryDescription("أخرى")).toContain("يكتب البائع وصف المنتج");
    expect(categoryByName("غير موجود")).toBeUndefined();
    expect(categoryDescription("غير موجود")).toBe("");
  });
  it("photo reminder is due only after 5 hours", () => {
    const now = Date.now();
    const fiveHoursAgo = new Date(now - 5 * 3600_000).toISOString();
    const fourHoursAgo = new Date(now - 4 * 3600_000).toISOString();
    expect(isPhotoReminderDue(fiveHoursAgo, now)).toBe(true);
    expect(isPhotoReminderDue(fourHoursAgo, now)).toBe(false);
    expect(isPhotoReminderDue(undefined, now)).toBe(false);
    expect(isPhotoReminderDue(null, now)).toBe(false);
    expect(isPhotoReminderDue("not-a-date", now)).toBe(false);
  });
  it("photo reminder needs a photo and respects snooze", () => {
    const old = new Date(Date.now() - 6 * 3600_000).toISOString();
    const recent = new Date(Date.now() - 1 * 3600_000).toISOString();
    expect(shouldShowPhotoReminder({ id: "p-old-photo", updated_at: old, photo_url: "x.jpg" })).toBe(true);
    expect(shouldShowPhotoReminder({ id: "p-old-nophoto", updated_at: old, photo_url: null })).toBe(false);
    expect(shouldShowPhotoReminder({ id: "p-recent-photo", updated_at: recent, photo_url: "x.jpg" })).toBe(false);
    expect(shouldShowPhotoReminder({ id: "p-old-nodate", photo_url: "x.jpg" })).toBe(false);
  });
  it("photo reminder snooze lasts 5 hours without throwing", () => {
    expect(() => snoozePhotoReminder("p-snooze-test")).not.toThrow();
    expect(isPhotoReminderSnoozed("p-snooze-test", Date.now() + 6 * 3600_000)).toBe(false);
  });
  it("tel: links use the international form for local numbers", () => {
    // الرقم المحلي 0944… يجب أن يصير ‎+963944…‎ في رابط tel:،
    // وإلا اتصل الهاتف برقم محلي خاطئ من خارج سوريا.
    expect(`tel:+${intlPhone("0944000001")}`).toBe("tel:+963944000001");
    // الجوال السوري العاري (9 أرقام تبدأ بـ9) يُطبَّع إلى 963… منذ
    // v1.5.25 (كونان): السوق سوري، وتركه كما هو كان يصنع حساباً ثانياً.
    expect(`tel:+${intlPhone("944000001")}`).toBe("tel:+963944000001");
    expect(`tel:+${intlPhone("963944000001")}`).toBe("tel:+963944000001");
    expect(`tel:+${intlPhone("+963944000001")}`).toBe("tel:+963944000001");
    expect(`tel:+${intlPhone("00963944000001")}`).toBe("tel:+963944000001");
    expect(`tel:+${intlPhone("0944-000-001")}`).toBe("tel:+963944000001");
  });
  it("escapeLike neutralises LIKE wildcards and the escape itself", () => {
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("a_b")).toBe("a\\_b");
    expect(escapeLike("a\\b")).toBe("a\\\\b");
    expect(escapeLike("100%_خصم\\")).toBe("100\\%\\_خصم\\\\");
    expect(escapeLike("بطاطا")).toBe("بطاطا");
    expect(escapeLike("")).toBe("");
  });
  it("search matches product name, description and shop name", () => {
    expect(searchOrFilter("بطاطا")).toBe(
      "name.ilike.%بطاطا%,description.ilike.%بطاطا%,shop.name.ilike.%بطاطا%",
    );
    expect(searchOrFilter("  بطاطا  ")).toBe(
      "name.ilike.%بطاطا%,description.ilike.%بطاطا%,shop.name.ilike.%بطاطا%",
    );
    expect(searchOrFilter("100%")).toBe(
      "name.ilike.%100\\%%,description.ilike.%100\\%%,shop.name.ilike.%100\\%%",
    );
  });
  it("newest sorts by updated_at descending and treats a missing date as oldest", () => {
    const pos: [number, number] = [36.0475, 37.4508];
    const dated = (id: string, updated_at?: string): Offer => {
      const o = offer(id, 7000);
      if (updated_at !== undefined) o.updated_at = updated_at;
      return o;
    };
    const sorted = sortOffers(
      [dated("old", "2026-11-01T00:00:00.000Z"), dated("new", "2026-12-02T00:00:00.000Z"), dated("nodate", undefined)],
      "newest",
      pos,
    );
    expect(sorted.map((o) => o.id)).toEqual(["new", "old", "nodate"]);
  });
  it("same-name comparison keeps only the exact name, cheapest first", () => {
    const a = { ...offer("a", 8000), name: "بطاطا" };
    const b = { ...offer("b", 7000), name: "بطاطا" };
    const c = { ...offer("c", 5000), name: "بطاطا حلوة" };
    expect(sameNameOffers([a, b, c], "بطاطا").map((o) => o.id)).toEqual(["b", "a"]);
    expect(sameNameOffers([a, b, c], "  بطاطا  ").map((o) => o.id)).toEqual(["b", "a"]);
    expect(sameNameOffers([c], "بطاطا")).toEqual([]);
  });
  it("renew is free once per 24 hours per product, independently", () => {
    const now = Date.now();
    const id = `p-renew-test-${now}`;
    expect(canRenewProduct(id, now)).toBe(true);
    markProductRenewed(id, now);
    expect(canRenewProduct(id, now)).toBe(false);
    expect(canRenewProduct(id, now + 23 * 3600_000)).toBe(false);
    expect(canRenewProduct(id, now + 24 * 3600_000)).toBe(true);
    // منتج آخر لا يتأثر بتجديد هذا المنتج.
    expect(canRenewProduct(`${id}-other`, now)).toBe(true);
  });
  it("escapeHtml renders shop text as text, never as markup", () => {
    expect(escapeHtml("<img src=x onerror=alert(1)>")).toBe("&lt;img src=x onerror=alert(1)&gt;");
    expect(escapeHtml("<script>alert(1)</script>")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(escapeHtml("دكان أبو أحمد & أولاده")).toBe("دكان أبو أحمد &amp; أولاده");
    expect(escapeHtml('"مقول" و \'مقول\'')).toBe("&quot;مقول&quot; و &#39;مقول&#39;");
    expect(escapeHtml("بطاطا")).toBe("بطاطا");
  });
});

describe("QA fix round v1.5.9 (D1–D8)", () => {
  it("D1: every real Arabic pickup label resolves to a real timestamp", () => {
    // الخميس 2026-12-03 10:00 UTC = 13:00 بتوقيت دمشق (سوريا على
    // ‎+3‎ دائماً منذ إلغاء التوقيت الصيفي — يتحقق منها Intl لا من افتراض).
    const now = new Date("2026-12-03T10:00:00Z").getTime();
    expect(pickupTimeToMs("اليوم بعد ساعة", now)).toBe(now + 3600_000);
    expect(pickupTimeToMs("اليوم بعد ساعتين", now)).toBe(now + 2 * 3600_000);
    // قبل المغرب = اليوم 18:00 دمشق = 15:00 UTC.
    expect(pickupTimeToMs("اليوم قبل المغرب", now)).toBe(new Date("2026-12-03T15:00:00Z").getTime());
    // غداً صباحاً/ظهراً = 09:00 / 12:00 دمشق = 06:00 / 09:00 UTC.
    expect(pickupTimeToMs("غداً صباحاً", now)).toBe(new Date("2026-12-04T06:00:00Z").getTime());
    expect(pickupTimeToMs("غداً ظهراً", now)).toBe(new Date("2026-12-04T09:00:00Z").getTime());
    expect(pickupTimeToMs("وقت غريب", now)).toBeNull();
    expect(pickupTimeToMs("", now)).toBeNull();
  });

  it("D1: pickup labels resolve across a month boundary", () => {
    // 31 كانون الأول 13:00 دمشق — «غداً» هو 1 كانون الثاني 09:00 دمشق = 06:00 UTC.
    const now = new Date("2026-12-31T10:00:00Z").getTime();
    expect(pickupTimeToMs("غداً صباحاً", now)).toBe(new Date("2027-01-01T06:00:00Z").getTime());
  });

  it("D2: rebook is blocked for a temporarily closed shop, before WhatsApp", () => {
    const openShop = { temp_closed: false, closed_until: null, closed_message: null };
    const closedShop = { temp_closed: true, closed_until: "2026-12-10", closed_message: "مسافر" };
    const inStock = { stock: 5 };
    // ساعة ثابتة قبل تاريخ العودة — الاختبار لا يموت بمرور الزمن الحقيقي.
    const now = new Date("2026-12-03T10:00:00Z").getTime();
    expect(rebookError(inStock, openShop, 2, false, now)).toBeNull();
    const err = rebookError(inStock, closedShop, 2, false, now);
    expect(err).not.toBeNull();
    expect(err!).toContain("مغلق مؤقتاً");
    expect(err!).toContain("2026-12-10");
    // نافد أولاً، ثم كمية غير صالحة، ثم كمية فوق المخزون.
    expect(rebookError({ stock: 0 }, openShop, 2)).toContain("نافد");
    expect(rebookError(inStock, openShop, 0)).toContain("غير صالحة");
    expect(rebookError(inStock, openShop, 9)).toContain("أكبر من المتوفر");
    expect(rebookError(null, openShop, 2)).toContain("غير متاح");
    expect(rebookError(inStock, null, 2)).toContain("غير متاح");
  });

  it("D3: booking quantity must be above zero and within stock", () => {
    expect(bookingQtyError(0, 5, "كغ")).toContain("أكبر من صفر");
    expect(bookingQtyError(-3, 5, "كغ")).toContain("أكبر من صفر");
    expect(bookingQtyError(NaN, 5, "كغ")).toContain("أكبر من صفر");
    expect(bookingQtyError(2.5, 5, "كغ")).toBeNull(); // عشرية مسموحة (كيلو).
    expect(bookingQtyError(6, 5, "كغ")).toContain("5 كغ فقط");
    expect(bookingQtyError(2, 5, "كغ")).toBeNull();
    expect(bookingQtyError(1000000, 5, "كغ")).toContain("5 كغ فقط");
    // N4: بلا مخزون معروف كان لا حد أعلى هنا؛ الآن الحد المطلق 100 يطبَّق.
    expect(bookingQtyError(1000000, null)).toContain("القصوى");
  });

  it("D3: bookingLink never sends 0, negative or NaN quantities to WhatsApp", () => {
    const textOf = (link: string) => decodeURIComponent(link.split("text=")[1]!);
    expect(textOf(bookingLink("0944000001", "بطاطا", "كغ", 0, "اليوم بعد ساعة"))).toContain("1 كغ بطاطا");
    expect(textOf(bookingLink("0944000001", "بطاطا", "كغ", -3, "اليوم بعد ساعة"))).toContain("1 كغ بطاطا");
    expect(textOf(bookingLink("0944000001", "بطاطا", "كغ", NaN, "اليوم بعد ساعة"))).toContain("1 كغ بطاطا");
    expect(textOf(bookingLink("0944000001", "بطاطا", "كغ", 2.5, "اليوم بعد ساعة"))).toContain("2.5 كغ بطاطا");
  });

  it("D4: impossible calendar dates are rejected, real ones accepted", () => {
    const now = new Date("2026-01-01T12:00:00Z").getTime();
    expect(parseStrictDateYYYYMMDD("2026-02-30")).toBeNull();
    expect(parseStrictDateYYYYMMDD("2027-02-29")).toBeNull(); // 2027 ليست كبيسة.
    expect(parseStrictDateYYYYMMDD("2026-04-31")).toBeNull();
    expect(parseStrictDateYYYYMMDD("2026-13-01")).toBeNull();
    expect(parseStrictDateYYYYMMDD("2026-00-10")).toBeNull();
    expect(parseStrictDateYYYYMMDD("2026-12-31")).toBe(new Date("2026-12-31T00:00:00Z").getTime());
    expect(parseStrictDateYYYYMMDD("2028-02-29")).toBe(new Date("2028-02-29T00:00:00Z").getTime()); // كبيسة.
    expect(isValidExpiryDate("2026-02-30", now)).toBe(false);
    expect(isValidExpiryDate("2027-02-30", now)).toBe(false);
    expect(isValidExpiryDate("2026-02-28", now)).toBe(true);
    expect(isValidExpiryDate("2028-02-29", now)).toBe(true);
    // تاريخ غير موجود لا يُعامل كمنتهٍ ولا كقريب الانتهاء (فشل مفتوح كما قبل).
    expect(isProductExpired({ expiry_date: "2026-02-30" }, now)).toBe(false);
    expect(isExpiringSoon({ expiry_date: "2026-02-30" }, now)).toBe(false);
  });

  it("D5: announcements reject bare-domain links (wa.me / t.me / facebook.com / any domain)", () => {
    expect(isValidAnnouncement("تابعني wa.me/963999999")).toBe(false);
    expect(isValidAnnouncement("قناتنا t.me/abu_jrin")).toBe(false);
    expect(isValidAnnouncement("فيسبوك facebook.com/shop")).toBe(false);
    expect(isValidAnnouncement("زوروا shop.example.com للمزيد")).toBe(false);
    expect(isValidAnnouncement("رابطنا example.com/shop")).toBe(false);
    expect(isValidAnnouncement("تابعونا على instagram.com/abu_jrin")).toBe(false);
    expect(isValidAnnouncement("https://wa.me/963999")).toBe(false);
    expect(isValidAnnouncement("سطر أول\nسطر ثانٍ")).toBe(false);
    // نص عادي — حتى بنقطة في آخره — مقبول.
    expect(isValidAnnouncement("وصل خبز طازج اليوم")).toBe(true);
    expect(isValidAnnouncement("وصل خبز طازج اليوم.")).toBe(true);
    expect(isValidAnnouncement("عرض خاص: 3 كغ بطاطا بسعر 2 كغ")).toBe(true);
  });

  it("D5: closed message is capped at 140 chars, truncated on display", () => {
    expect(CLOSED_MESSAGE_MAX_LENGTH).toBe(140);
    expect(isValidClosedMessage("مسافر — أعود يوم الأحد")).toBe(true);
    expect(isValidClosedMessage("x".repeat(140))).toBe(true);
    expect(isValidClosedMessage("x".repeat(141))).toBe(false);
    const label = tempClosedLabel({ closed_message: "x".repeat(500), closed_until: "2026-12-10" });
    expect(label.length).toBeLessThan(200);
    expect(label).toContain("…");
    expect(label).toContain("2026-12-10");
  });

  it("D6: an invalid closed_until means closed, never reopened", () => {
    const now = Date.now();
    expect(isShopTemporarilyClosed({ temp_closed: true, closed_until: "garbage" }, now)).toBe(true);
    expect(isShopTemporarilyClosed({ temp_closed: true, closed_until: "not-a-date" }, now)).toBe(true);
  });

  it("D7: cheapest badge never marks an out-of-stock product", () => {
    expect(cheapestId([offer("a", 7000, 0), offer("b", 8000, 0)])).toBeUndefined();
    expect(cheapestId([])).toBeUndefined();
    expect(cheapestId([offer("a", 7000, 0), offer("b", 8000, 3)])).toBe("b");
  });

  it("D8: Arabic plurals — 1 / 2 / 3–10 / 11+", () => {
    expect(arabicPlural(1, "ساعة", "ساعتين", "ساعات")).toBe("ساعة");
    expect(arabicPlural(2, "ساعة", "ساعتين", "ساعات")).toBe("ساعتين");
    expect(arabicPlural(5, "ساعة", "ساعتين", "ساعات")).toBe("ساعات");
    expect(arabicPlural(10, "ساعة", "ساعتين", "ساعات")).toBe("ساعات");
    expect(arabicPlural(15, "ساعة", "ساعتين", "ساعات")).toBe("ساعة");
    const now = Date.now();
    expect(renewWaitLabel(now + 5 * 3600_000, now)).toBe("بعد 5 ساعات");
    expect(renewWaitLabel(now + 2 * 3600_000, now)).toBe("بعد 2 ساعتين");
    expect(renewWaitLabel(now + 30 * 60000, now)).toBe("بعد 30 دقيقة");
    expect(renewWaitLabel(now + 5 * 60000, now)).toBe("بعد 5 دقائق");
    expect(renewWaitLabel(now + 2 * 60000, now)).toBe("بعد 2 دقيقتين");
    expect(cacheAgeLabel(now - 5 * 3600_000, now)).toBe("محفوظة قبل 5 ساعات");
    expect(cacheAgeLabel(now - 2 * 3600_000, now)).toBe("محفوظة قبل 2 ساعتين");
    expect(cacheAgeLabel(now - 5 * 60000, now)).toBe("محفوظة قبل 5 دقائق");
    expect(cacheAgeLabel(now - 2 * 60000, now)).toBe("محفوظة قبل 2 دقيقتين");
    expect(cacheAgeLabel(now - 3 * 24 * 3600_000, now)).toBe("محفوظة قبل 3 أيام");
    expect(cacheAgeLabel(now - 15 * 24 * 3600_000, now)).toBe("محفوظة قبل 15 يوم");
  });
});

describe("v1.5.9 follow-ups and features", () => {
  it("same-name comparison normalizes Arabic (alef/hamza/tashkeel), not case", () => {
    const a = { ...offer("a", 8000), name: "أحمد" };
    const b = { ...offer("b", 7000), name: "احمد" };
    const c = { ...offer("c", 6000), name: "بَطَاطَا" };
    const d = { ...offer("d", 5000), name: "بطاطا" };
    const e = { ...offer("e", 4000), name: "Tomato" };
    const f = { ...offer("f", 3000), name: "tomato" };
    // ألف/همزة: «أحمد» تطابق «احمد».
    expect(sameNameOffers([a, b], "أحمد").map((o) => o.id)).toEqual(["b", "a"]);
    // تشكيل: «بَطَاطَا» تطابق «بطاطا».
    expect(sameNameOffers([c, d], "بطاطا").map((o) => o.id)).toEqual(["d", "c"]);
    // لاتينية: بلا حساسية لحالة الأحرف.
    expect(sameNameOffers([e, f], "TOMATO").map((o) => o.id)).toEqual(["f", "e"]);
    // ة لا تُطبَّع إلى ه: «مكتبة» لا تطابق «مكتبه».
    const g = { ...offer("g", 1000), name: "مكتبة" };
    expect(sameNameOffers([g], "مكتبه")).toEqual([]);
  });

  it("empty search returns no text filter, not a match-all %%", () => {
    expect(searchOrFilter("")).toBe("");
    expect(searchOrFilter("   ")).toBe("");
    expect(searchOrFilter(",,,")).toBe("");
    expect(searchOrFilter("بطاطا")).toContain("name.ilike.%بطاطا%");
    expect(searchOrFilter("بطاطا")).not.toContain("%%");
  });

  it("renew is blocked by the server timestamp (updated_at), with a next time", () => {
    const now = Date.now();
    const fresh = { updated_at: new Date(now - 2 * 3600_000).toISOString() };
    const blockedUntil = renewServerBlockedUntil(fresh, now);
    expect(blockedUntil).not.toBeNull();
    expect(blockedUntil!).toBeGreaterThan(now);
    expect(renewWaitLabel(blockedUntil!, now)).toContain("ساعة");
    const old = { updated_at: new Date(now - 25 * 3600_000).toISOString() };
    expect(renewServerBlockedUntil(old, now)).toBeNull();
    expect(renewServerBlockedUntil({}, now)).toBeNull();
    expect(renewServerBlockedUntil({ updated_at: "not-a-date" }, now)).toBeNull();
  });

  it("temporary closure ends automatically at the return date", () => {
    const now = Date.now();
    const future = new Date(now + 3 * 24 * 3600_000).toISOString().slice(0, 10);
    const past = new Date(now - 24 * 3600_000).toISOString().slice(0, 10);
    expect(isShopTemporarilyClosed({ temp_closed: true, closed_until: future }, now)).toBe(true);
    expect(isShopTemporarilyClosed({ temp_closed: true, closed_until: past }, now)).toBe(false);
    expect(isShopTemporarilyClosed({ temp_closed: true, closed_until: null }, now)).toBe(true);
    expect(isShopTemporarilyClosed({ temp_closed: false, closed_until: future }, now)).toBe(false);
    expect(isShopTemporarilyClosed({ temp_closed: null, closed_until: null }, now)).toBe(false);
  });

  it("expiry: soon within 7 days, expired after the date, invalid past dates rejected", () => {
    const now = new Date("2026-12-03T12:00:00Z").getTime();
    const in3 = { expiry_date: "2026-12-06" };
    const in30 = { expiry_date: "2027-01-02" };
    const yesterday = { expiry_date: "2026-12-02" };
    expect(isExpiringSoon(in3, now)).toBe(true);
    expect(isExpiringSoon(in30, now)).toBe(false);
    expect(isExpiringSoon(yesterday, now)).toBe(false);
    expect(isProductExpired(yesterday, now)).toBe(true);
    expect(isProductExpired(in3, now)).toBe(false);
    expect(isProductExpired({}, now)).toBe(false);
    expect(isValidExpiryDate("2026-12-10", now)).toBe(true);
    expect(isValidExpiryDate("2026-12-02", now)).toBe(false);
    expect(isValidExpiryDate("10-12-2026", now)).toBe(false);
    expect(isValidExpiryDate("", now)).toBe(false);
  });

  it("booking WhatsApp message carries product, quantity and pickup time", () => {
    const link = bookingLink("0944000001", "بطاطا", "كغ", 3, "اليوم بعد ساعتين");
    expect(link).toMatch(/^https:\/\/wa\.me\/963944000001\?text=/);
    const text = decodeURIComponent(link.split("text=")[1]!);
    expect(text).toContain("3 كغ بطاطا");
    expect(text).toContain("اليوم بعد ساعتين");
    expect(text).toContain("نقداً عند الاستلام");
  });

  it("announcement must be one short line without links", () => {
    expect(isValidAnnouncement("وصل خبز طازج اليوم")).toBe(true);
    expect(isValidAnnouncement("")).toBe(false);
    expect(isValidAnnouncement("x".repeat(141))).toBe(false);
    expect(isValidAnnouncement("زوروا https://example.com")).toBe(false);
    expect(isValidAnnouncement("تابعونا على www.example.com")).toBe(false);
  });

  it("offline cache round-trips offers and labels its age honestly", () => {
    const now = Date.now();
    saveOffersCache([offer("cache-1", 7000)]);
    const cached = loadOffersCache();
    expect(cached).not.toBeNull();
    expect(cached!.offers.map((o) => o.id)).toEqual(["cache-1"]);
    // الصور لا تُخزَّن دون اتصال — نص وأسعار فقط.
    expect((cached!.offers[0] as Offer & { photoSrc?: string | null }).photoSrc).toBeNull();
    expect(cacheAgeLabel(now, now)).toBe("محفوظة الآن");
    expect(cacheAgeLabel(now - 3 * 3600_000, now)).toContain("3 ساعات");
    expect(cacheAgeLabel(now - 2 * 24 * 3600_000, now)).toContain("يومين");
  });
});

describe("v1.5.10 follow-ups (N1/N4/N5/N8–N10)", () => {
  it("N1/N8: «قبل المغرب» بعد 18:00 دمشق يدوَّر إلى مغرب الغد لا إلى وقت ماضٍ", () => {
    // 20:00 دمشق 3 كانون الأول = 17:00 UTC — مغرب الغد 18:00 دمشق = 15:00 UTC في 4 كانون الأول.
    const evening = new Date("2026-12-03T17:00:00Z").getTime();
    expect(pickupTimeToMs("اليوم قبل المغرب", evening)).toBe(new Date("2026-12-04T15:00:00Z").getTime());
    expect(pickupTimeToMs("اليوم قبل المغرب", evening)!).toBeGreaterThan(evening);
    // عند 18:00 تماماً (15:00 UTC) الوقت «الآن» لا مستقبل — يدوَّر أيضاً.
    expect(pickupTimeToMs("اليوم قبل المغرب", new Date("2026-12-03T15:00:00Z").getTime())).toBe(
      new Date("2026-12-04T15:00:00Z").getTime(),
    );
    // قبل 18:00 بقليل يبقى مغرب اليوم نفسه.
    expect(pickupTimeToMs("اليوم قبل المغرب", new Date("2026-12-03T14:59:00Z").getTime())).toBe(
      new Date("2026-12-03T15:00:00Z").getTime(),
    );
    // عبور نهاية الشهر: 31 كانون الأول مساءً ← 1 كانون الثاني 18:00 دمشق.
    expect(pickupTimeToMs("اليوم قبل المغرب", new Date("2026-12-31T17:00:00Z").getTime())).toBe(
      new Date("2027-01-01T15:00:00Z").getTime(),
    );
  });

  it("N8: خيارات الاستلام المتاحة تستبعد «قبل المغرب» بعد 18:00 دمشق", () => {
    const midday = new Date("2026-12-03T10:00:00Z").getTime(); // 13:00 دمشق
    expect(availablePickupOptions(midday)).toEqual([
      "اليوم بعد ساعة",
      "اليوم بعد ساعتين",
      "اليوم قبل المغرب",
      "غداً صباحاً",
      "غداً ظهراً",
    ]);
    const evening = new Date("2026-12-03T17:00:00Z").getTime(); // 20:00 دمشق
    expect(availablePickupOptions(evening)).toEqual([
      "اليوم بعد ساعة",
      "اليوم بعد ساعتين",
      "غداً صباحاً",
      "غداً ظهراً",
    ]);
  });

  it("N4: حد أقصى مطلق 100 للحجز الواحد في الفحص وعند الإرسال", () => {
    expect(MAX_BOOKING_QTY).toBe(100);
    expect(bookingQtyError(100, null)).toBeNull();
    expect(bookingQtyError(100, 200)).toBeNull();
    expect(bookingQtyError(101, null)).toContain("القصوى");
    expect(bookingQtyError(1000000, null)).toContain("القصوى");
    // حد المخزون ما زال يسبق الحد المطلق عند مخزون أقل منه.
    expect(bookingQtyError(101, 5, "كغ")).toContain("5 كغ فقط");
    // bookingLink يقصّ إلى 100 بدل إرسال آلاف.
    const textOf = (link: string) => decodeURIComponent(link.split("text=")[1]!);
    expect(textOf(bookingLink("0944000001", "بطاطا", "كغ", 5000, "اليوم بعد ساعة"))).toContain("100 كغ بطاطا");
    expect(textOf(bookingLink("0944000001", "بطاطا", "كغ", 2, "اليوم بعد ساعة"))).toContain("2 كغ بطاطا");
  });

  it("N4: إعادة حجز بكمية فوق الحد الأقصى مرفوضة برسالة الحد", () => {
    const openShop = { temp_closed: false, closed_until: null, closed_message: null };
    expect(rebookError({ stock: 200 }, openShop, 150)).toContain("الحد الأقصى");
    expect(rebookError({ stock: 200 }, openShop, 100)).toBeNull();
  });

  it("N5: روابط مموّهة بمسافات («wa. me») مرفوضة في الإعلان، والعربي البريء يمرّ", () => {
    expect(isValidAnnouncement("تابعني wa. me/963999")).toBe(false);
    expect(isValidAnnouncement("رابطنا wa . me/963999")).toBe(false);
    expect(isValidAnnouncement("قناتنا t . me/abu_jrin")).toBe(false);
    expect(isValidAnnouncement("زوروا example . com/shop")).toBe(false);
    expect(isValidAnnouncement("تابعني wa.\u200bme/963999")).toBe(false); // محرف صفري
    expect(isValidAnnouncement("تابعني WA. ME/963999")).toBe(false);
    // نص عربي بريء — حتى بنقطة أو أرقام عشرية — ما زال مقبولاً.
    expect(isValidAnnouncement("خصم 50%. اليوم فقط")).toBe(true);
    expect(isValidAnnouncement("سعر الكغ 3.5 ل.س")).toBe(true);
    expect(isValidAnnouncement("دكان د. أحمد — خبز طازج")).toBe(true);
  });

  it("N10: إعادة حجز منتج منتهٍ برسالة مميزة لا العامة", () => {
    const openShop = { temp_closed: false, closed_until: null, closed_message: null };
    const closedShop = { temp_closed: true, closed_until: "2026-12-10", closed_message: "مسافر" };
    // غياب العرض مع علَم انتهاء (مصفّى من fetchOffers).
    expect(rebookError(null, openShop, 2, true)).toContain("منتهي");
    expect(rebookError(null, openShop, 2)).toContain("غير متاح");
    // عرض حاضر بتاريخ منتهٍ.
    expect(rebookError({ stock: 5, expiry_date: "2020-01-01" }, openShop, 2)).toContain("منتهي");
    // الانتهاء يسبق الإغلاق والنفاد في الرسالة.
    expect(
      rebookError({ stock: 5, expiry_date: "2020-01-01" }, closedShop, 2, false, new Date("2026-12-03T10:00:00Z").getTime()),
    ).toContain("منتهي");
    expect(rebookError({ stock: 0, expiry_date: "2020-01-01" }, openShop, 2)).toContain("منتهي");
    // غير منتهٍ يبقى كما قبل.
    expect(rebookError({ stock: 5, expiry_date: "2999-01-01" }, openShop, 2)).toBeNull();
  });
});

describe("v1.5.11 (79): product availability toggle", () => {
  it("isProductAvailable needs the flag open AND stock above zero", () => {
    expect(isProductAvailable({ stock: 5 })).toBe(true); // قبل التهجير: undefined = متوفر.
    expect(isProductAvailable({ stock: 5, is_available: true })).toBe(true);
    expect(isProductAvailable({ stock: 5, is_available: false })).toBe(false);
    expect(isProductAvailable({ stock: 0 })).toBe(false);
    expect(isProductAvailable({ stock: 0, is_available: true })).toBe(false);
    expect(isProductAvailable({ stock: 5, is_available: null })).toBe(true);
  });

  it("cheapest skips products flagged unavailable even with stock", () => {
    const flagged = { ...offer("a", 7000), is_available: false };
    expect(cheapestId([flagged, offer("b", 8000), offer("c", 7500)])).toBe("c");
    expect(cheapestId([flagged, offer("b", 8000, 0)])).toBeUndefined();
  });

  it("rebook is blocked for a flagged-unavailable product, before WhatsApp", () => {
    const openShop = { temp_closed: false, closed_until: null, closed_message: null };
    expect(rebookError({ stock: 5, is_available: false }, openShop, 2)).toContain("نافد");
    expect(rebookError({ stock: 5, is_available: true }, openShop, 2)).toBeNull();
    expect(rebookError({ stock: 5 }, openShop, 2)).toBeNull();
  });
});
