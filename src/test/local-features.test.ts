import { beforeEach, describe, expect, it } from "vitest";
import {
  addNotification, checkFollowedShopNewProducts, checkReopenedShops, checkRestocked,
  isComfortableView, isDataSaver, isFavoriteProduct, isFollowingShop, loadBookings,
  loadFollowedShops, loadNotifications, loadOpenAlerts, loadWaitlistProductIds,
  mergeServerBookingStatuses, resolvePickupTime, saveBooking, setComfortableView, setDataSaver, toggleFavoriteProduct, toggleFollowShop,
  toggleOpenAlert, toggleWaitlistProduct, unreadNotificationCount, updateBookingStatus,
  upcomingBookingReminders,
} from "@/lib/local";
import { pickupTimeToMs } from "@/lib/market";

beforeEach(() => {
  localStorage.clear();
});

describe("local-first features (v1.5.9)", () => {
  it("data saver and comfortable view are off by default and persist", () => {
    expect(isDataSaver()).toBe(false);
    expect(isComfortableView()).toBe(false);
    setDataSaver(true);
    setComfortableView(true);
    expect(isDataSaver()).toBe(true);
    expect(isComfortableView()).toBe(true);
    setDataSaver(false);
    expect(isDataSaver()).toBe(false);
    expect(isComfortableView()).toBe(true);
  });

  it("favorites toggle products independently of shops", () => {
    expect(toggleFavoriteProduct("p-1")).toBe(true);
    expect(isFavoriteProduct("p-1")).toBe(true);
    expect(toggleFavoriteProduct("p-1")).toBe(false);
    expect(isFavoriteProduct("p-1")).toBe(false);
    expect(isFavoriteProduct("p-2")).toBe(false);
  });

  it("followed shops produce one aggregated notification per shop", () => {
    expect(toggleFollowShop("s-1")).toBe(true);
    expect(isFollowingShop("s-1")).toBe(true);
    expect(loadFollowedShops()).toEqual(["s-1"]);
    const offers = [
      { id: "p-1", name: "بطاطا", shop: { id: "s-1", name: "دكان أبو أحمد" } },
      { id: "p-2", name: "بصل", shop: { id: "s-1", name: "دكان أبو أحمد" } },
      { id: "p-3", name: "خبز", shop: { id: "s-2", name: "دكان آخر" } },
    ];
    // أول فحص: المنتجات الثلاثة «جديدة» لكن دكاناً واحداً فقط يُتابَع —
    // تنبيه مجمّع واحد لا تنبيهان.
    expect(checkFollowedShopNewProducts(offers)).toBe(1);
    expect(loadNotifications()).toHaveLength(1);
    expect(loadNotifications()[0]!.body).toContain("2 منتجات");
    // فحص ثانٍ بنفس المنتجات: لا تنبيهات جديدة.
    expect(checkFollowedShopNewProducts(offers)).toBe(0);
    // منتج جديد ثالث في الدكان المتابَع: تنبيه واحد جديد.
    const more = [...offers, { id: "p-4", name: "طماطم", shop: { id: "s-1", name: "دكان أبو أحمد" } }];
    expect(checkFollowedShopNewProducts(more)).toBe(1);
    expect(loadNotifications()).toHaveLength(2);
  });

  it("open alerts fire once when a closed shop reopens, then clear", () => {
    expect(toggleOpenAlert("s-1")).toBe(true);
    expect(loadOpenAlerts()).toEqual(["s-1"]);
    const closed = [{ id: "s-1", name: "دكان أبو أحمد", temp_closed: true, closed_until: null }];
    expect(checkReopenedShops(closed)).toBe(0);
    expect(loadOpenAlerts()).toEqual(["s-1"]);
    const open = [{ id: "s-1", name: "دكان أبو أحمد", temp_closed: false, closed_until: null }];
    expect(checkReopenedShops(open)).toBe(1);
    expect(loadNotifications()[0]!.title).toContain("فتح دكان أبو أحمد");
    expect(loadOpenAlerts()).toEqual([]);
    // لا تكرار عند الفحص مجدداً.
    expect(checkReopenedShops(open)).toBe(0);
  });

  it("waitlist notifies once on restock, then removes the product", () => {
    expect(toggleWaitlistProduct("p-9")).toBe(true);
    expect(loadWaitlistProductIds()).toEqual(["p-9"]);
    expect(checkRestocked({ id: "p-9", name: "بطاطا", stock: 0 })).toBe(false);
    expect(checkRestocked({ id: "p-9", name: "بطاطا", stock: 5 })).toBe(true);
    expect(loadNotifications()[0]!.kind).toBe("restocked");
    expect(loadWaitlistProductIds()).toEqual([]);
    expect(checkRestocked({ id: "p-9", name: "بطاطا", stock: 5 })).toBe(false);
  });

  it("notifications do not duplicate the same title within 24 hours", () => {
    addNotification({ kind: "new-product", title: "منتجات جديدة في دكان أبو أحمد", body: "x" });
    addNotification({ kind: "new-product", title: "منتجات جديدة في دكان أبو أحمد", body: "x" });
    expect(loadNotifications()).toHaveLength(1);
    expect(unreadNotificationCount()).toBe(1);
  });

  it("bookings save locally, update status, and remind within 2 hours of pickup", () => {
    const now = Date.now();
    const b = saveBooking({
      productId: "p-1",
      productName: "بطاطا",
      shopId: "s-1",
      shopName: "دكان أبو أحمد",
      qty: 2,
      unit: "كغ",
      pickupTime: new Date(now + 3600_000).toISOString(),
      status: "pending",
    });
    expect(loadBookings()).toHaveLength(1);
    expect(loadBookings()[0]!.status).toBe("pending");
    updateBookingStatus(b.id, "confirmed");
    expect(loadBookings()[0]!.status).toBe("confirmed");
    expect(upcomingBookingReminders(now)).toHaveLength(1);
    // حجز بعد 5 ساعات: لا تذكير بعد.
    saveBooking({
      productId: "p-2",
      productName: "بصل",
      shopId: "s-1",
      shopName: "دكان أبو أحمد",
      qty: 1,
      unit: "كغ",
      pickupTime: new Date(now + 5 * 3600_000).toISOString(),
      status: "pending",
    });
    expect(upcomingBookingReminders(now)).toHaveLength(1);
  });

  it("D1: reminders work with real Arabic pickup labels, not ISO only", () => {
    const now = Date.now();
    const base = {
      productId: "p-ar",
      productName: "بطاطا",
      shopId: "s-1",
      shopName: "دكان أبو أحمد",
      qty: 2,
      unit: "كغ",
      status: "pending" as const,
    };
    // كل التسميات العربية الخمس كما تحفظها صفحة المنتج (مع الطابع الزمني).
    for (const label of ["اليوم بعد ساعة", "اليوم بعد ساعتين", "اليوم قبل المغرب", "غداً صباحاً", "غداً ظهراً"] as const) {
      saveBooking({ ...base, productId: `p-${label}`, pickupTime: label, pickupAt: pickupTimeToMs(label, now) });
    }
    const reminded = upcomingBookingReminders(now);
    // «بعد ساعة» و«بعد ساعتين» ضمن ساعتين؛ «قبل المغرب» وغداً أبعد من ساعتين
    // (إلا إن كان الوقت قريباً من المغرب فعلاً — عندها يظهر أيضاً، فنتحقق
    // من وجود الأولين لا من العدد الدقيق).
    const names = reminded.map((r) => r.pickupTime);
    expect(names).toContain("اليوم بعد ساعة");
    expect(names).toContain("اليوم بعد ساعتين");
    expect(names).not.toContain("غداً صباحاً");
    expect(names).not.toContain("غداً ظهراً");
    // حجز مؤكد أيضاً يُذكَّر، وحجز مستلَم لا يُذكَّر.
    expect(upcomingBookingReminders(now).length).toBeGreaterThanOrEqual(2);
  });

  it("D1: legacy bookings without a stored timestamp resolve from label + creation time", () => {
    const now = Date.now();
    // حجز قديم (قبل الإصلاح) بلا pickupAt: «اليوم بعد ساعة» من لحظة إنشائه.
    saveBooking({
      productId: "p-legacy",
      productName: "بصل",
      shopId: "s-1",
      shopName: "دكان أبو أحمد",
      qty: 1,
      unit: "كغ",
      pickupTime: "اليوم بعد ساعة",
      status: "confirmed",
    });
    const saved = loadBookings()[0]!;
    expect(resolvePickupTime(saved)).not.toBeNull();
    expect(resolvePickupTime(saved)!).toBeGreaterThan(now);
    expect(resolvePickupTime(saved)! - now).toBeLessThanOrEqual(2 * 3600_000);
    expect(upcomingBookingReminders(now)).toHaveLength(1);
    // تسمية مجهولة بلا طابع: لا وقت، لا تذكير، لا عطل.
    saveBooking({
      productId: "p-unknown",
      productName: "خبز",
      shopId: "s-1",
      shopName: "دكان أبو أحمد",
      qty: 1,
      unit: "قطعة",
      pickupTime: "وقت غريب",
      status: "pending",
    });
    const unknown = loadBookings().find((b) => b.productId === "p-unknown")!;
    expect(resolvePickupTime(unknown)).toBeNull();
    expect(upcomingBookingReminders(now)).toHaveLength(1);
  });

  it("D1: saveBooking rejects zero and negative quantities", () => {
    const base = {
      productId: "p-q",
      productName: "بطاطا",
      shopId: "s-1",
      shopName: "دكان أبو أحمد",
      unit: "كغ",
      pickupTime: "اليوم بعد ساعة",
      status: "pending" as const,
    };
    expect(() => saveBooking({ ...base, qty: 0 })).toThrow(RangeError);
    expect(() => saveBooking({ ...base, qty: -3 })).toThrow(RangeError);
    expect(() => saveBooking({ ...base, qty: 2.5 })).not.toThrow();
    expect(loadBookings()).toHaveLength(1);
  });

  it("D6: invalid closed_until is treated as closed — no false reopen alert", () => {
    expect(toggleOpenAlert("s-1")).toBe(true);
    const garbage = [{ id: "s-1", name: "دكان أبو أحمد", temp_closed: true, closed_until: "garbage" }];
    expect(checkReopenedShops(garbage)).toBe(0);
    expect(loadOpenAlerts()).toEqual(["s-1"]); // الإشارة تبقى — الدكان ما زال مغلقاً.
    expect(loadNotifications()).toHaveLength(0); // لا تنبيه «فتح» كاذب.
    // وعندما يفتح فعلاً يصل التنبيه.
    const open = [{ id: "s-1", name: "دكان أبو أحمد", temp_closed: false, closed_until: null }];
    expect(checkReopenedShops(open)).toBe(1);
    expect(loadNotifications()[0]!.title).toContain("فتح دكان أبو أحمد");
  });
});

describe("B1 hotfix: server booking statuses merge into the local list", () => {
  const base = {
    productId: "p-1",
    productName: "بطاطا",
    shopId: "s-1",
    shopName: "دكان أبو أحمد",
    qty: 2,
    unit: "كغ",
    pickupTime: "اليوم بعد ساعتين",
    status: "pending" as const,
  };

  it("server confirmed overrides local pending — the B1 happy path", () => {
    const b = saveBooking({ ...base, serverId: "srv-1" });
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-1", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.id).toBe(b.id);
    expect(merged[0]!.status).toBe("confirmed");
    // الدمج نقي: النسخة المحلية نفسها لا تتغير.
    expect(loadBookings()[0]!.status).toBe("pending");
  });

  it("server picked_up overrides local confirmed", () => {
    saveBooking({ ...base, serverId: "srv-2", status: "confirmed" });
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-2", status: "picked_up", pickup_time: "اليوم بعد ساعتين", pickup_at: null },
    ]);
    expect(merged[0]!.status).toBe("picked_up");
  });

  it("unknown server status is ignored — local status kept, never a bogus status", () => {
    saveBooking({ ...base, serverId: "srv-3" });
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-3", status: "bogus", pickup_time: "اليوم بعد ساعتين", pickup_at: null },
    ]);
    expect(merged[0]!.status).toBe("pending");
  });

  it("server row with no local match creates no phantom booking", () => {
    saveBooking({ ...base, serverId: "srv-4" });
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-unknown", status: "confirmed", pickup_time: "غداً صباحاً", pickup_at: null },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.status).toBe("pending");
  });

  it("guest booking without serverId is untouched — even by a row with the same local id", () => {
    const guest = saveBooking({ ...base }); // بلا serverId
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: guest.id, status: "confirmed", pickup_time: "غداً صباحاً", pickup_at: null },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.status).toBe("pending");
    expect(merged[0]!.pickupTime).toBe("اليوم بعد ساعتين");
  });

  it("server pickup_at updates the merged pickup time used by reminders", () => {
    const now = Date.now();
    // محلياً بعد 5 ساعات: بلا تذكير. الخادم يقول بعد ساعة: يظهر التذكير.
    saveBooking({ ...base, serverId: "srv-5", pickupAt: now + 5 * 3600_000 });
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-5", status: "confirmed", pickup_time: "اليوم بعد ساعة", pickup_at: new Date(now + 3600_000).toISOString() },
    ]);
    expect(merged[0]!.pickupTime).toBe("اليوم بعد ساعة");
    expect(resolvePickupTime(merged[0]!)).toBe(now + 3600_000);
    expect(upcomingBookingReminders(now, merged)).toHaveLength(1);
    expect(upcomingBookingReminders(now)).toHaveLength(0); // النسخة المحلية وحدها ما زالت بعيدة.
  });

  it("S1: server picked_up / no_show bookings produce no reminder", () => {
    const now = Date.now();
    saveBooking({ ...base, serverId: "srv-6", status: "confirmed", pickupAt: now + 3600_000 });
    saveBooking({ ...base, productId: "p-2", serverId: "srv-7", status: "confirmed", pickupAt: now + 3600_000 });
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-6", status: "picked_up", pickup_time: "اليوم بعد ساعة", pickup_at: new Date(now + 3600_000).toISOString() },
      { id: "srv-7", status: "no_show", pickup_time: "اليوم بعد ساعة", pickup_at: new Date(now + 3600_000).toISOString() },
    ]);
    expect(merged.map((b) => b.status).sort()).toEqual(["no_show", "picked_up"]);
    expect(upcomingBookingReminders(now, merged)).toHaveLength(0);
  });

  it("S1: server-confirmed booking within 2 hours still reminds from the merged list", () => {
    const now = Date.now();
    saveBooking({ ...base, serverId: "srv-8", pickupAt: now + 3600_000 });
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-8", status: "confirmed", pickup_time: "اليوم بعد ساعة", pickup_at: new Date(now + 3600_000).toISOString() },
    ]);
    expect(merged[0]!.status).toBe("confirmed");
    expect(upcomingBookingReminders(now, merged)).toHaveLength(1);
  });
});
