import { beforeEach, describe, expect, it } from "vitest";
import {
  addNotification, applyLocalReschedule, applyLocalStatus, applyOptimisticReschedule, applyOptimisticStatus, BOOKING_STATUS_LABEL, checkFollowedShopNewProducts, checkReopenedShops, checkRestocked,
  isComfortableView, isDataSaver, isFavoriteProduct, isFollowingShop, loadBookings,
  loadFollowedShops, loadNotifications, loadOpenAlerts, loadWaitlistProductIds,
  mergeServerBookingStatuses, orphanBookings, persistBookings, resolvePickupTime, retryOrphanBookings, saveBooking, serverBookingInsertRow, setComfortableView, setDataSaver, toggleFavoriteProduct, toggleFollowShop,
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

  it("waitlist does NOT notify when the flag is off, even with stock — and notifies when the flag reopens", () => {
    expect(toggleWaitlistProduct("p-9")).toBe(true);
    expect(checkRestocked({ id: "p-9", name: "بطاطا", stock: 5, is_available: false })).toBe(false);
    expect(loadNotifications()).toHaveLength(0);
    expect(loadWaitlistProductIds()).toEqual(["p-9"]);
    expect(checkRestocked({ id: "p-9", name: "بطاطا", stock: 5, is_available: true })).toBe(true);
    expect(loadNotifications()[0]!.kind).toBe("restocked");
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

describe("v1.5.10 S2: orphan bookings (no serverId) are matched and retried without duplicates", () => {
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

  it("saveBooking stamps a stable clientKey equal to the local id", () => {
    const b = saveBooking({ ...base });
    expect(b.clientKey).toBe(b.id);
    expect(loadBookings()[0]!.clientKey).toBe(b.id);
  });

  it("saveBooking rejects quantities above the absolute cap (N4)", () => {
    expect(() => saveBooking({ ...base, qty: 101 })).toThrow(RangeError);
    expect(() => saveBooking({ ...base, qty: 100 })).not.toThrow();
  });

  it("orphan merge: a server row carrying the booking's client_key stamps its serverId", () => {
    const orphan = saveBooking({ ...base }); // يتيم: بلا serverId
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-orphan", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null, client_key: orphan.clientKey ?? null },
    ]);
    expect(merged[0]!.serverId).toBe("srv-orphan");
    expect(merged[0]!.status).toBe("confirmed");
    // الدمج نقي: المحلي نفسه بلا serverId حتى تحفظه الصفحة.
    expect(loadBookings()[0]!.serverId).toBeUndefined();
  });

  /**
   * حجز قديم حقيقي من v1.5.9: مخزّن بلا خاصية clientKey أصلاً
   * (local.ts القديم لا يعرفها). تمرير clientKey: null إلى
   * saveBooking لا يصنعه — فـ `??` يستبدل null بالمعرّف — لذا
   * ننشئ الحجز ثم نحذف الخاصية من المخزّن قبل القراءة.
   */
  function saveLegacyBooking(): void {
    const b = saveBooking({ ...base });
    persistBookings(
      loadBookings().map((x) => {
        if (x.id !== b.id) return x;
        const copy = { ...x };
        delete copy.clientKey; // بلا الخاصية أصلاً، كما يخزّنها v1.5.9.
        return copy;
      }),
    );
  }

  it("orphan merge: a legacy booking without clientKey matches a real v1.5.9 row (client_key NULL) by product + pickup time", () => {
    // صف واقعي من v1.5.9: إدخاله لا يحوي client_key أبداً فعموده NULL
    // حتماً — لا صف بـ client_key = id المحلي (الاختبار القديم كان
    // يصنع صفاً مستحيلاً فيمرّ كذباً).
    saveLegacyBooking();
    expect(loadBookings()[0]!.clientKey).toBeUndefined();
    const merged = mergeServerBookingStatuses(
      loadBookings(),
      [
        { id: "srv-legacy", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 },
      ],
      "buyer-1",
    );
    expect(merged[0]!.serverId).toBe("srv-legacy");
    expect(merged[0]!.status).toBe("confirmed");
  });

  it("orphan merge: a legacy booking does NOT match a NULL-key row with a different pickup time", () => {
    saveLegacyBooking();
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-other-time", status: "confirmed", pickup_time: "غداً صباحاً", pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 },
    ]);
    expect(merged[0]!.serverId).toBeUndefined();
    expect(merged[0]!.status).toBe("pending");
  });

  it("orphan merge: two matching NULL-key rows are ambiguous — no match, no wrong stamp", () => {
    saveLegacyBooking();
    const row = { status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 } as const;
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-a", ...row },
      { id: "srv-b", ...row },
    ]);
    expect(merged[0]!.serverId).toBeUndefined();
    expect(merged[0]!.status).toBe("pending");
  });

  it("orphan merge (S2-E): two identical legacy orphans + ONE NULL-key row — only one is stamped, the other stays orphaned and is re-inserted", async () => {
    // يتيمان قديمان متطابقان تماماً (نفس المنتج والموعد والدكان
    // والكمية والمشتري، بلا clientKey) وصف خادم واحد يطابقهما:
    // الصف يُستهلَك بأول يتيم؛ الثاني يبقى يتيماً فتعيد محاولته
    // إدخاله كصف جديد، بدل أن يُختم بنفس serverId فيضيع عن المالك.
    saveLegacyBooking();
    saveLegacyBooking();
    expect(loadBookings()).toHaveLength(2);
    expect(loadBookings().every((b) => b.clientKey === undefined)).toBe(true);
    const serverRows = [
      { id: "srv-only", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 },
    ];
    const merged = mergeServerBookingStatuses(loadBookings(), serverRows, "buyer-1");
    expect(merged.filter((b) => b.serverId === "srv-only")).toHaveLength(1);
    expect(merged.filter((b) => !b.serverId)).toHaveLength(1);
    expect(merged.find((b) => !b.serverId)!.status).toBe("pending");
    // إعادة المحاولة: اليتيم الباقي يُدخَل كصف جديد.
    let calls = 0;
    const insert = async () => {
      calls++;
      return { serverId: "srv-second" };
    };
    const retried = await retryOrphanBookings(merged, "buyer-1", insert);
    expect(retried.retried).toBe(1);
    expect(calls).toBe(1);
    expect(retried.list.filter((b) => b.serverId === "srv-only")).toHaveLength(1);
    expect(retried.list.filter((b) => b.serverId === "srv-second")).toHaveLength(1);
  });

  it("orphan merge (S2-E2): two identical legacy orphans + ONE NULL-key row across TWO visits — a failed first-visit retry must never let the second visit double-stamp the remaining orphan", async () => {
    // السيناريو المقاس من الفاحص: يتيمان قديمان متطابقان + صف واحد.
    // الزيارة الأولى تختم واحداً فقط (صحيح) وتُحفظ القائمة المدموجة
    // (كما تفعل الصفحة عند ظهور serverId جديد)، ثم يفشل إدخال
    // إعادة المحاولة (انقطاع عابر بعد نجاح الجلب) فيبقى الثاني
    // يتيماً في المخزن. في الزيارة الثانية يُعاد تحميل القائمة
    // المحفوظة ودمجها من جديد — ويجب ألا يُختم اليتيم الباقي
    // بنفس serverId أبداً، بل يبقى يتيماً قابلاً لإعادة المحاولة.
    // مجموعة claimed وحدها لا تمنع هذا: هي تمريرة واحدة فقط، أما
    // الختم المحفوظ في القائمة نفسها فيعبر الزيارات.
    saveLegacyBooking();
    saveLegacyBooking();
    const serverRows = [
      { id: "srv-only", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 },
    ];
    // الزيارة 1: دمج أول — واحد فقط يُختم.
    const merged1 = mergeServerBookingStatuses(loadBookings(), serverRows, "buyer-1");
    expect(merged1.filter((b) => b.serverId === "srv-only")).toHaveLength(1);
    expect(merged1.filter((b) => !b.serverId)).toHaveLength(1);
    // الصفحة تحفظ القائمة المدموجة فور ظهور serverId جديد.
    persistBookings(merged1);
    // إعادة المحاولة تفشل (الإدخال يعيد null) — الصفحة لا تحفظ
    // شيئاً عند succeeded = 0، فيبقى اليتيم الثاني يتيماً في المخزن.
    let calls = 0;
    const failingInsert = async () => {
      calls++;
      return null;
    };
    const visit1Retry = await retryOrphanBookings(loadBookings(), "buyer-1", failingInsert);
    expect(visit1Retry.retried).toBe(1);
    expect(visit1Retry.succeeded).toBe(0);
    expect(calls).toBe(1);
    expect(loadBookings().filter((b) => !b.serverId)).toHaveLength(1);
    // الزيارة 2: إعادة تحميل القائمة المحفوظة ودمجها من جديد
    // بنفس صفوف الخادم — اليتيم الباقي يجب ألا يُختم بـ srv-only.
    const merged2 = mergeServerBookingStatuses(loadBookings(), serverRows, "buyer-1");
    expect(merged2.filter((b) => b.serverId === "srv-only")).toHaveLength(1);
    expect(merged2.filter((b) => !b.serverId)).toHaveLength(1);
    expect(merged2.find((b) => !b.serverId)!.status).toBe("pending");
    // وإعادة محاولته ما زالت ممكنة: تُدخَل كصف جديد مميز.
    const insert = async () => {
      calls++;
      return { serverId: "srv-second" };
    };
    const visit2Retry = await retryOrphanBookings(merged2, "buyer-1", insert);
    expect(visit2Retry.retried).toBe(1);
    expect(visit2Retry.succeeded).toBe(1);
    expect(calls).toBe(2);
    expect(visit2Retry.list.filter((b) => b.serverId === "srv-only")).toHaveLength(1);
    expect(visit2Retry.list.filter((b) => b.serverId === "srv-second")).toHaveLength(1);
  });

  it("orphan merge: a non-legacy booking (with clientKey) never matches a NULL-key row heuristically", () => {
    saveBooking({ ...base }); // clientKey = id (من v1.5.10 فصاعداً)
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-null", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 },
    ]);
    expect(merged[0]!.serverId).toBeUndefined();
  });

  it("retry: legacy orphan with a matching NULL-key server row creates NO second row", async () => {
    // التدفق الحقيقي للصفحة: دمج أولاً ثم إعادة محاولة. الدمج يختم
    // اليتيم القديم بمعرّف صفه على الخادم، فلا يبقى يتيم أصلاً ولا
    // يُستدعى الإدخال — الصف الواحد يبقى واحداً.
    saveLegacyBooking();
    const legacy = loadBookings()[0]!;
    const serverRows = [
      { id: "srv-legacy", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 },
    ];
    const merged = mergeServerBookingStatuses(loadBookings(), serverRows, "buyer-1");
    expect(merged[0]!.serverId).toBe("srv-legacy");
    let calls = 0;
    const insert = async () => {
      calls++;
      return { serverId: "srv-duplicate" };
    };
    const retried = await retryOrphanBookings(merged, "buyer-1", insert);
    expect(retried.retried).toBe(0);
    expect(calls).toBe(0);
    expect(retried.list[0]!.serverId).toBe("srv-legacy");
    expect(legacy.id).not.toBe("srv-duplicate");
  });

  it("orphan merge: no matching client_key row leaves the orphan untouched", () => {
    saveBooking({ ...base });
    const merged = mergeServerBookingStatuses(loadBookings(), [
      { id: "srv-other", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null, client_key: "someone-elses-key" },
    ]);
    expect(merged[0]!.serverId).toBeUndefined();
    expect(merged[0]!.status).toBe("pending");
  });

  it("insert row carries client_key and the buyer id (guest: null)", () => {
    const b = saveBooking({ ...base });
    const row = serverBookingInsertRow(b, "buyer-1");
    expect(row.client_key).toBe(b.id);
    expect(row.buyer_id).toBe("buyer-1");
    expect(row.product_id).toBe("p-1");
    expect(row.status).toBe("pending");
    expect(serverBookingInsertRow(b, null).buyer_id).toBeNull();
    expect(orphanBookings(loadBookings())).toHaveLength(1);
    expect(orphanBookings([{ ...b, serverId: "srv-1" }])).toHaveLength(0);
  });

  it("retry: failure then success stamps the serverId — and a second run creates no duplicate", async () => {
    // خادم وهمي بقيد UNIQUE على client_key: إدخال عادي؛ النجاح الثاني
    // ينشئ الصف، والثالثة لا يتيم فيها أصلاً.
    const store = new Map<string, string>();
    let calls = 0;
    const insert = async (row: { client_key: string }) => {
      calls++;
      if (calls === 1) return null; // فشل أول محاولة (انقطاع).
      const existing = store.get(row.client_key);
      if (existing) return { serverId: existing };
      const id = `srv-${store.size + 1}`;
      store.set(row.client_key, id);
      return { serverId: id };
    };
    const b = saveBooking({ ...base });
    const first = await retryOrphanBookings(loadBookings(), "buyer-1", insert);
    expect(first.succeeded).toBe(0);
    expect(first.list[0]!.serverId).toBeUndefined();
    expect(store.size).toBe(0);
    const second = await retryOrphanBookings(first.list, "buyer-1", insert);
    expect(second.retried).toBe(1);
    expect(second.succeeded).toBe(1);
    expect(second.list[0]!.serverId).toBe("srv-1");
    expect(store.size).toBe(1);
    // تشغيل ثالث بعد الختم: لا يتيم أصلاً فلا استدعاء خادم ولا صف جديد.
    const third = await retryOrphanBookings(second.list, "buyer-1", insert);
    expect(third.retried).toBe(0);
    expect(calls).toBe(2);
    expect(store.size).toBe(1);
  });

  it("retry: an already-existing confirmed row is NEVER overwritten (registered buyer)", async () => {
    // الخلل 2: صف مؤكد على الخادم + إعادة محاولة يتيم → يبقى confirmed.
    // الخادم الوهمي يحاكي الإدخال العادي: تعارض UNIQUE يرجع «موجود»
    // مع المعرّف دون لمس الصف — لا كتابة لـ status إطلاقاً.
    const store = new Map<string, { id: string; status: string }>();
    store.set("local-1", { id: "srv-9", status: "confirmed" });
    const insert = async (row: { client_key: string }) => {
      const existing = store.get(row.client_key);
      if (existing) return { alreadyExists: true, serverId: existing.id } as const;
      const id = `srv-${store.size + 1}`;
      store.set(row.client_key, { id, status: "pending" });
      return { serverId: id };
    };
    saveBooking({ ...base });
    // اجعل المعرّف المحلي يطابق مفتاح الصف الموجود.
    const list = loadBookings();
    const orphan = { ...list[0]!, id: "local-1", clientKey: "local-1" };
    const { list: next, succeeded } = await retryOrphanBookings([orphan], "buyer-1", insert);
    expect(succeeded).toBe(1);
    expect(next[0]!.serverId).toBe("srv-9");
    expect(store.get("local-1")!.status).toBe("confirmed"); // لم تُرجَع إلى pending.
    expect(store.size).toBe(1); // لا صف ثانٍ.
  });

  it("retry: an already-existing confirmed row is NEVER overwritten (guest)", async () => {
    // الضيف بلا قراءة: تعارض 23505 يُعلَّم synced دون معرّف، والصف
    // المؤكد على الخادم يبقى مؤكداً — لا كتابة فوقه إطلاقاً.
    const store = new Map<string, { id: string; status: string }>();
    store.set("local-g", { id: "srv-g", status: "confirmed" });
    const insert = async (row: { client_key: string }) => {
      if (store.has(row.client_key)) return { alreadyExists: true } as const;
      const id = `srv-${store.size + 1}`;
      store.set(row.client_key, { id, status: "pending" });
      return { synced: true } as const;
    };
    saveBooking({ ...base });
    const list = loadBookings();
    const orphan = { ...list[0]!, id: "local-g", clientKey: "local-g" };
    const { list: next, succeeded } = await retryOrphanBookings([orphan], null, insert);
    expect(succeeded).toBe(1);
    expect(next[0]!.serverSynced).toBe(true);
    expect(next[0]!.serverId).toBeUndefined();
    expect(store.get("local-g")!.status).toBe("confirmed");
    expect(store.size).toBe(1);
    expect(orphanBookings(next)).toHaveLength(0); // لا تُعاد المحاولة.
  });

  it("retry: one orphan failing does not block the others", async () => {
    saveBooking({ ...base, productId: "p-a" });
    saveBooking({ ...base, productId: "p-b" });
    const insert = async (row: { client_key: string; product_id: string }) => {
      if (row.product_id === "p-a") return null;
      return { serverId: "srv-b" };
    };
    const { list, retried, succeeded } = await retryOrphanBookings(loadBookings(), "buyer-1", insert);
    expect(retried).toBe(2);
    expect(succeeded).toBe(1);
    expect(list.find((x) => x.productId === "p-b")!.serverId).toBe("srv-b");
    expect(list.find((x) => x.productId === "p-a")!.serverId).toBeUndefined();
  });

  it("retry: an insert that throws is treated as failure, not a crash", async () => {
    saveBooking({ ...base });
    const { list, succeeded } = await retryOrphanBookings(loadBookings(), "buyer-1", async () => {
      throw new Error("network down");
    });
    expect(succeeded).toBe(0);
    expect(list[0]!.serverId).toBeUndefined();
  });

  it("retry: guest insert without a returned id marks serverSynced and is not retried", async () => {
    // الضيف: الإدخال بلا RETURNING ينجح دون معرّف — يُعلَّم synced
    // فلا تُعاد محاولته كل زيارة، ولا يُحسب يتيماً بعدها.
    saveBooking({ ...base });
    let calls = 0;
    const insert = async () => {
      calls++;
      return { synced: true } as const;
    };
    const first = await retryOrphanBookings(loadBookings(), null, insert);
    expect(first.succeeded).toBe(1);
    expect(first.list[0]!.serverId).toBeUndefined();
    expect(first.list[0]!.serverSynced).toBe(true);
    expect(orphanBookings(first.list)).toHaveLength(0);
    const second = await retryOrphanBookings(first.list, null, insert);
    expect(second.retried).toBe(0);
    expect(calls).toBe(1);
  });
});

describe("v1.5.10 O1: optimistic query-data updates for setStatus / reschedule", () => {
  const rows = [
    { id: "srv-1", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null },
    { id: "srv-2", status: "pending", pickup_time: "غداً صباحاً", pickup_at: null },
  ];

  it("applyOptimisticStatus changes only the matching row, purely", () => {
    const next = applyOptimisticStatus(rows, "srv-1", "picked_up");
    expect(next[0]!.status).toBe("picked_up");
    expect(next[1]!.status).toBe("pending");
    expect(rows[0]!.status).toBe("confirmed"); // الأصل لم يتغير.
    expect(applyOptimisticStatus(rows, "srv-missing", "picked_up")).toEqual(rows);
  });

  it("applyOptimisticReschedule resets to pending with the new time, only for that row", () => {
    const iso = new Date("2026-12-04T06:00:00Z").toISOString();
    const next = applyOptimisticReschedule(rows, "srv-1", "غداً صباحاً", iso);
    expect(next[0]).toEqual({ id: "srv-1", status: "pending", pickup_time: "غداً صباحاً", pickup_at: iso });
    expect(next[1]).toEqual(rows[1]);
    expect(rows[0]!.status).toBe("confirmed"); // الأصل لم يتغير.
  });

  it("applyLocalStatus / applyLocalReschedule are pure local-list transforms", () => {
    const b = saveBooking({
      productId: "p-1", productName: "بطاطا", shopId: "s-1", shopName: "دكان أبو أحمد",
      qty: 2, unit: "كغ", pickupTime: "غداً صباحاً", pickupAt: 1000, status: "confirmed",
    });
    const list = loadBookings();
    const changed = applyLocalStatus(list, b.id, "picked_up");
    expect(changed[0]!.status).toBe("picked_up");
    expect(list[0]!.status).toBe("confirmed"); // الأصل لم يتغير.
    const rescheduled = applyLocalReschedule(list, b.id, "غداً ظهراً", 2000);
    expect(rescheduled[0]!).toMatchObject({ status: "pending", pickupTime: "غداً ظهراً", pickupAt: 2000 });
    expect(list[0]!.status).toBe("confirmed");
    expect(list[0]!.pickupTime).toBe("غداً صباحاً");
  });

  it("O1 fix: server failure restores the LOCAL list too (status) — no phantom picked_up after offline reload", () => {
    // مسار setStatus في bookings.tsx حرفياً: لقطة → كتابة متفائلة
    // محلية → فشل خادم → استعادة اللقطة.
    const b = saveBooking({
      productId: "p-1", productName: "بطاطا", shopId: "s-1", shopName: "دكان أبو أحمد",
      qty: 2, unit: "كغ", pickupTime: "اليوم بعد ساعتين", status: "confirmed", serverId: "srv-1",
    });
    const prevLocal = loadBookings(); // اللقطة قبل الكتابة المتفائلة.
    persistBookings(applyLocalStatus(prevLocal, b.id, "picked_up"));
    expect(loadBookings()[0]!.status).toBe("picked_up"); // يظهر متفائلاً أولاً.
    // فشل الخادم (محاكاة): تُستعاد اللقطة المحلية كما تُستعاد لقطة الاستعلام.
    persistBookings(prevLocal);
    expect(loadBookings()[0]!.status).toBe("confirmed"); // حقيقة الخادم، لا كذبة محلية.
    expect(loadBookings()).toEqual(prevLocal);
  });

  it("O1 fix: server failure restores the LOCAL list too (reschedule: status + time) — no success without server success", () => {
    // مسار إعادة الجدولة في bookings.tsx حرفياً: لقطة → كتابة متفائلة
    // (موعد جديد + pending) → فشل خادم → استعادة اللقطة. تنبيه
    // النجاح في الصفحة داخل فرع نجاح الخادم فقط، فلا يظهر هنا أبداً
    // (تحقق بالقراءة: toast.success داخل .then النجاح لا خارجه).
    const b = saveBooking({
      productId: "p-1", productName: "بطاطا", shopId: "s-1", shopName: "دكان أبو أحمد",
      qty: 2, unit: "كغ", pickupTime: "غداً صباحاً", pickupAt: 1000, status: "confirmed", serverId: "srv-1",
    });
    const prevLocal = loadBookings();
    persistBookings(applyLocalReschedule(prevLocal, b.id, "غداً ظهراً", 2000));
    const optimistic = loadBookings()[0]!;
    expect(optimistic.pickupTime).toBe("غداً ظهراً");
    expect(optimistic.status).toBe("pending");
    // فشل الخادم: استعادة اللقطة المحلية.
    persistBookings(prevLocal);
    const restored = loadBookings()[0]!;
    expect(restored.pickupTime).toBe("غداً صباحاً");
    expect(restored.pickupAt).toBe(1000);
    expect(restored.status).toBe("confirmed");
    expect(loadBookings()).toEqual(prevLocal);
  });
});

describe("v1.5.11 C (116): orphan rescheduled / status-changed locally before first merge", () => {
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
  // صف خادم موجود فعلاً لليتيم: الإدخال الأول نجح وضاع الرد (التعريف
  // الدقيق للباحث — البند 116): الصف يحمل client_key والوقت القديم.
  const existingRow = (status = "confirmed") => ({
    id: "srv-orphan",
    status,
    pickup_time: "اليوم بعد ساعتين",
    pickup_at: null,
    client_key: "PLACEHOLDER",
    product_id: "p-1",
    shop_id: "s-1",
    buyer_id: "buyer-1",
    qty: 2,
  });

  function saveLegacyBooking(): void {
    const b = saveBooking({ ...base });
    persistBookings(
      loadBookings().map((x) => {
        if (x.id !== b.id) return x;
        const copy = { ...x };
        delete copy.clientKey;
        return copy;
      }),
    );
  }

  it("RED-1: rescheduled orphan WITH an existing server row — merge stamps it but must NOT overwrite the new local time (or the pending status) with the old server values", () => {
    const orphan = saveBooking({ ...base });
    // إعادة جدولة محلية بلا اتصال قبل أول دمج (الصفحة لا تحدّث
    // الخادم بلا serverId — bookings.tsx:237).
    persistBookings(applyLocalReschedule(loadBookings(), orphan.id, "غداً صباحاً", 2000));
    expect(loadBookings()[0]!.pickupTime).toBe("غداً صباحاً");
    const row = { ...existingRow(), client_key: orphan.clientKey ?? orphan.id };
    const merged = mergeServerBookingStatuses(loadBookings(), [row], "buyer-1");
    expect(merged[0]!.serverId).toBe("srv-orphan");
    // الوقت الجديد محلياً أحدث من صف الخادم — يجب أن يبقى.
    expect(merged[0]!.pickupTime).toBe("غداً صباحاً");
    expect(merged[0]!.pickupAt).toBe(2000);
    // إعادة الجدولة أبطلت التأكيد — الحالة تبقى pending لا confirmed.
    expect(merged[0]!.status).toBe("pending");
  });

  it("RED-2: orphan marked picked_up locally — merge stamps it but must NOT revert the status to the server row's confirmed", () => {
    const orphan = saveBooking({ ...base });
    // المشتري علّم «تم الاستلام» محلياً (بلا serverId فلا تحديث خادم).
    persistBookings(applyLocalStatus(loadBookings(), orphan.id, "picked_up"));
    expect(loadBookings()[0]!.status).toBe("picked_up");
    const row = { ...existingRow(), client_key: orphan.clientKey ?? orphan.id };
    const merged = mergeServerBookingStatuses(loadBookings(), [row], "buyer-1");
    expect(merged[0]!.serverId).toBe("srv-orphan");
    expect(merged[0]!.status).toBe("picked_up");
  });

  it("RED-3: legacy orphan (no clientKey) rescheduled locally — merge must still find its NULL-key row via the pre-reschedule time", () => {
    saveLegacyBooking();
    const legacy = loadBookings()[0]!;
    persistBookings(applyLocalReschedule(loadBookings(), legacy.id, "غداً صباحاً", 2000));
    expect(loadBookings()[0]!.pickupTime).toBe("غداً صباحاً");
    const merged = mergeServerBookingStatuses(
      loadBookings(),
      [
        { id: "srv-legacy", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 },
      ],
      "buyer-1",
    );
    expect(merged[0]!.serverId).toBe("srv-legacy");
    expect(merged[0]!.pickupTime).toBe("غداً صباحاً");
    expect(merged[0]!.status).toBe("pending");
  });

  it("applyLocalReschedule records the pre-reschedule time on the FIRST reschedule of an orphan only", () => {
    const orphan = saveBooking({ ...base });
    const once = applyLocalReschedule(loadBookings(), orphan.id, "غداً صباحاً", 2000);
    expect(once[0]!.originalPickupTime).toBe("اليوم بعد ساعتين");
    expect(once[0]!.pickupTime).toBe("غداً صباحاً");
    // إعادة جدولة ثانية بلا اتصال: العلامة تبقى الوقت الأصلي لا الوسيط.
    const twice = applyLocalReschedule(once, orphan.id, "غداً ظهراً", 3000);
    expect(twice[0]!.originalPickupTime).toBe("اليوم بعد ساعتين");
    expect(twice[0]!.pickupTime).toBe("غداً ظهراً");
    // نفس الوقت مجدداً: لا علامة جديدة ولا تغيير.
    const same = applyLocalReschedule(loadBookings(), orphan.id, "اليوم بعد ساعتين", 1000);
    expect(same[0]!.originalPickupTime).toBeUndefined();
    // حجز مختوم (له serverId): الصفحة تحدّث الخادم مباشرة فلا علامة.
    const stamped = saveBooking({ ...base, serverId: "srv-1" });
    const stampedRescheduled = applyLocalReschedule(loadBookings(), stamped.id, "غداً صباحاً", 2000);
    expect(stampedRescheduled.find((b) => b.id === stamped.id)!.originalPickupTime).toBeUndefined();
  });

  it("applyLocalStatus marks a status change on an orphan as unsynced, and never on a stamped booking", () => {
    const orphan = saveBooking({ ...base });
    const changed = applyLocalStatus(loadBookings(), orphan.id, "picked_up");
    expect(changed[0]!.statusUnsynced).toBe(true);
    const stamped = saveBooking({ ...base, serverId: "srv-1", status: "confirmed" as const });
    const stampedChanged = applyLocalStatus(loadBookings(), stamped.id, "picked_up");
    expect(stampedChanged.find((b) => b.id === stamped.id)!.statusUnsynced).toBeUndefined();
    // إعادة جدولة حجز مختوم تمسح أي علامة قديمة (التغيير يذهب للخادم الآن).
    const withMarker = loadBookings().map((b) =>
      b.id === stamped.id ? { ...b, statusUnsynced: true as const, originalPickupTime: "اليوم بعد ساعتين" } : b,
    );
    const cleared = applyLocalReschedule(withMarker, stamped.id, "غداً صباحاً", 2000);
    const row = cleared.find((b) => b.id === stamped.id)!;
    expect(row.statusUnsynced).toBeUndefined();
    expect(row.originalPickupTime).toBeUndefined();
  });

  it("guard intact: without any local change, merge still adopts the server time and status", () => {
    const orphan = saveBooking({ ...base });
    const row = { ...existingRow(), client_key: orphan.clientKey ?? orphan.id };
    const merged = mergeServerBookingStatuses(loadBookings(), [row], "buyer-1");
    expect(merged[0]!.serverId).toBe("srv-orphan");
    expect(merged[0]!.status).toBe("confirmed");
    expect(merged[0]!.pickupTime).toBe("اليوم بعد ساعتين");
  });

  it("guard intact: a server row already carrying the NEW time wins — the marker only guards the stale pre-reschedule row", () => {
    const orphan = saveBooking({ ...base });
    persistBookings(applyLocalReschedule(loadBookings(), orphan.id, "غداً صباحاً", 2000));
    // الخادم لحق بالموعد الجديد أصلاً (دفع سابق ناجح) والمالك أكده.
    const row = {
      id: "srv-orphan",
      status: "confirmed",
      pickup_time: "غداً صباحاً",
      pickup_at: new Date(2000).toISOString(),
      client_key: orphan.clientKey ?? orphan.id,
    };
    const merged = mergeServerBookingStatuses(loadBookings(), [row], "buyer-1");
    expect(merged[0]!.serverId).toBe("srv-orphan");
    expect(merged[0]!.pickupTime).toBe("غداً صباحاً");
    expect(merged[0]!.status).toBe("confirmed");
  });

  it("ambiguity preserved: one NULL-key row matches the current time and another the original time — no match", () => {
    saveLegacyBooking();
    const legacy = loadBookings()[0]!;
    persistBookings(applyLocalReschedule(loadBookings(), legacy.id, "غداً صباحاً", 2000));
    const row = { status: "confirmed", pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 } as const;
    const merged = mergeServerBookingStatuses(
      loadBookings(),
      [
        { id: "srv-new-time", ...row, pickup_time: "غداً صباحاً" },
        { id: "srv-old-time", ...row, pickup_time: "اليوم بعد ساعتين" },
      ],
      "buyer-1",
    );
    expect(merged[0]!.serverId).toBeUndefined();
    expect(merged[0]!.status).toBe("pending");
  });

  it("page flow: reschedule → merge → retry creates NO second row (the stamped orphan is not retried)", async () => {
    saveLegacyBooking();
    const legacy = loadBookings()[0]!;
    persistBookings(applyLocalReschedule(loadBookings(), legacy.id, "غداً صباحاً", 2000));
    const serverRows = [
      { id: "srv-legacy", status: "confirmed", pickup_time: "اليوم بعد ساعتين", pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 },
    ];
    const merged = mergeServerBookingStatuses(loadBookings(), serverRows, "buyer-1");
    expect(merged[0]!.serverId).toBe("srv-legacy");
    let calls = 0;
    const insert = async () => {
      calls++;
      return { serverId: "srv-duplicate" };
    };
    const retried = await retryOrphanBookings(merged, "buyer-1", insert);
    expect(retried.retried).toBe(0);
    expect(calls).toBe(0);
    expect(retried.list[0]!.serverId).toBe("srv-legacy");
    expect(retried.list[0]!.pickupTime).toBe("غداً صباحاً");
  });
});

describe("v1.5.12 O1: a NULL pickup_time server row is treated as stale", () => {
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
  const rowFor = (orphan: { clientKey?: string | null; id: string }, status = "confirmed", pickup_time: string | null = null) => ({
    id: "srv-null-time",
    status,
    pickup_time,
    pickup_at: null,
    client_key: orphan.clientKey ?? orphan.id,
    product_id: "p-1",
    shop_id: "s-1",
    buyer_id: "buyer-1",
    qty: 2,
  });

  it("a rescheduled orphan merged against a NULL-time row keeps its new time AND its pending status", () => {
    const orphan = saveBooking({ ...base });
    persistBookings(applyLocalReschedule(loadBookings(), orphan.id, "غداً صباحاً", 2000));
    const merged = mergeServerBookingStatuses(loadBookings(), [rowFor(orphan)], "buyer-1");
    expect(merged[0]!.serverId).toBe("srv-null-time");
    expect(merged[0]!.pickupTime).toBe("غداً صباحاً");
    expect(merged[0]!.pickupAt).toBe(2000);
    // الوقت بلا قيمة في الصف لا يعني أن الخادم أحدث — الحالة المحلية تبقى.
    expect(merged[0]!.status).toBe("pending");
  });

  it("guard: a stamped booking merged against a NULL-time row still adopts the row status (no local change to protect)", () => {
    const stamped = saveBooking({ ...base, serverId: "srv-1" });
    const merged = mergeServerBookingStatuses(
      loadBookings(),
      [{ ...rowFor(stamped), id: "srv-1" }],
      "buyer-1",
    );
    expect(merged[0]!.status).toBe("confirmed");
    expect(merged[0]!.pickupTime).toBe("اليوم بعد ساعتين");
  });

  it("guard: a legacy orphan (no clientKey) is NOT matched heuristically to a NULL-time row", () => {
    const b = saveBooking({ ...base });
    persistBookings(
      loadBookings().map((x) => {
        if (x.id !== b.id) return x;
        const copy = { ...x };
        delete copy.clientKey;
        return copy;
      }),
    );
    const merged = mergeServerBookingStatuses(
      loadBookings(),
      [{ id: "srv-null", status: "confirmed", pickup_time: null, pickup_at: null, client_key: null, product_id: "p-1", shop_id: "s-1", buyer_id: "buyer-1", qty: 2 }],
      "buyer-1",
    );
    expect(merged[0]!.serverId).toBeUndefined();
    expect(merged[0]!.status).toBe("pending");
  });
});

describe("v1.5.12 (120): booking cancellation", () => {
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
  const rowFor = (b: { clientKey?: string | null; id: string }, status: string) => ({
    id: "srv-1",
    status,
    pickup_time: "اليوم بعد ساعتين",
    pickup_at: null,
    client_key: b.clientKey ?? b.id,
    product_id: "p-1",
    shop_id: "s-1",
    buyer_id: "buyer-1",
    qty: 2,
  });

  it("the cancelled label exists", () => {
    expect(BOOKING_STATUS_LABEL.cancelled).toBe("ملغى");
  });

  it("merge adopts a server 'cancelled' for a stamped booking", () => {
    const stamped = saveBooking({ ...base, serverId: "srv-1" });
    const merged = mergeServerBookingStatuses(loadBookings(), [rowFor(stamped, "cancelled")], "buyer-1");
    expect(merged[0]!.status).toBe("cancelled");
  });

  it("a local cancel on an orphan is marked unsynced and survives the merge", () => {
    const orphan = saveBooking({ ...base });
    persistBookings(applyLocalStatus(loadBookings(), orphan.id, "cancelled"));
    expect(loadBookings()[0]!.statusUnsynced).toBe(true);
    const merged = mergeServerBookingStatuses(loadBookings(), [rowFor(orphan, "confirmed")], "buyer-1");
    expect(merged[0]!.serverId).toBe("srv-1");
    expect(merged[0]!.status).toBe("cancelled");
  });

  it("a cancelled orphan is retried as a cancelled row, not as pending", () => {
    const orphan = saveBooking({ ...base });
    persistBookings(applyLocalStatus(loadBookings(), orphan.id, "cancelled"));
    const row = serverBookingInsertRow(loadBookings()[0]!, "buyer-1");
    expect(row.status).toBe("cancelled");
    expect(row.client_key).toBe(orphan.clientKey ?? orphan.id);
  });

  it("cancelled bookings get no pickup reminder", () => {
    saveBooking({ ...base, status: "cancelled", pickupAt: Date.now() + 3600_000 });
    expect(upcomingBookingReminders(Date.now(), loadBookings())).toHaveLength(0);
    expect(loadBookings()[0]!.status).toBe("cancelled");
  });
});
