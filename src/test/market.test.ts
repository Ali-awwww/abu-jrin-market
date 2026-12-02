import { describe, expect, it } from "vitest";
import { CATEGORIES, canRenewProduct, categoryByName, categoryDescription, cheapestId, escapeHtml, escapeLike, intlPhone, isOpenAt, isPhotoReminderDue, isPhotoReminderSnoozed, isValidTimeHHMM, markProductRenewed, sameNameOffers, searchOrFilter, shouldShowPhotoReminder, snoozePhotoReminder, sortOffers, whatsappLink, type Offer } from "@/lib/market";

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
    // رقم بلا صفر أول وبلا بادئة دولية يُترك كما هو: لا يمكن معرفة أنه سوري.
    expect(`tel:+${intlPhone("944000001")}`).toBe("tel:+944000001");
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
      if (updated_at!== undefined) o.updated_at = updated_at;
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
      const a = {...offer("a", 8000), name: "بطاطا"};
      const b = {...offer("b", 7000), name: "بطاطا"};
      const c = {...offer("c", 5000), name: "بطاطا حلوة"};
      expect(sameNameOffers([a, b, c], "بطاطا").map((o) => o.id)).toEqual(["b", "a"]);
      expect(sameNameOffers([a, b, c], " بطاطا ").map((o) => o.id)).toEqual(["b", "a"]);
      expect(sameNameOffers([c], "بطاطا").toEqual([]);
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
