// التخزين المحلي أولاً: تفضيلات ومفضلة ومتابعة وحجوزات وتنبيهات هادئة.
// كل شيء هنا يعمل دون اتصال ودون خادم؛ الخادم يُستخدم فقط حيث يلزم
// أن يرى الطرف الآخر البيانات (قائمة الانتظار والبلاغات والإحصائيات
// والحجوزات المسجلة — انظر market.ts وملفات الصفحات).
// بيانات دفتر الديون (أسماء وأرقام زبائن — بأمر علي نفسه) استثناء
// واحد مقصود: تبقى على هذا الجهاز فقط ولا تُرسل إلى أي خادم أبداً،
// ولا تُضمَّن في أي حمولة خادم ولا في أي تقرير.
// لا أرقام هواتف ولا بيانات شخصية أخرى تُخزَّن هنا أبداً.

import { supabase } from "@/integrations/supabase/client";
import { availablePickupOptions, isProductAvailable, MAX_BOOKING_QTY, pickupTimeToMs } from "./market";
import { emptyDebtsDoc, validateDebtsDoc, type DebtsDoc } from "./debts";

const PREFIX = "abu-jrin-";

function readJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return fallback;
    return (JSON.parse(raw) ?? fallback) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    // التخزين ممتلئ أو محظور: الميزة تتوقف بصمت دون كسر التطبيق.
    return false;
  }
}

function readBool(key: string): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(PREFIX + key) === "1";
  } catch {
    return false;
  }
}

function writeBool(key: string, value: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(PREFIX + key, value ? "1" : "0");
  } catch {
    // تجاهل بصمت.
  }
}

/* ---------- التفضيلات (105 توفير البيانات، 107 الوضع المبسّط) ---------- */

/** وضع توفير البيانات: يوقف تحميل صور المنتجات تلقائياً. */
export function isDataSaver(): boolean {
  return readBool("data-saver");
}
export function setDataSaver(value: boolean): void {
  writeBool("data-saver", value);
}

/** الوضع المريح (خط أكبر وأزرار أكبر ورئيسية مختصرة) — يُسمى «عرض مريح»
 * لا «وضع كبار السن»: التصميم لاحتياج محدد لا لرقم عمر. */
export function isComfortableView(): boolean {
  return readBool("comfortable-view");
}
/** حدث يُطلق عند تبديل «عرض مريح» فيتبدّل الصنف فوراً بلا تحديث صفحة (كونان 2026-12-16). */
export const COMFORTABLE_VIEW_EVENT = "abu-jrin:comfortable-view";

export function setComfortableView(value: boolean): void {
  writeBool("comfortable-view", value);
  try {
    window.dispatchEvent(new CustomEvent(COMFORTABLE_VIEW_EVENT, { detail: value }));
  } catch {
    // بلا نافذة (خادم): الحفظ المحلي وحده يكفي.
  }
}

/* ---------- المفضلة (84) ---------- */

export type Favorites = { products: string[]; shops: string[] };

export function loadFavorites(): Favorites {
  const f = readJson<Favorites>("favorites", { products: [], shops: [] });
  return { products: Array.isArray(f.products) ? f.products : [], shops: Array.isArray(f.shops) ? f.shops : [] };
}

export function isFavoriteProduct(productId: string): boolean {
  return loadFavorites().products.includes(productId);
}
export function isFavoriteShop(shopId: string): boolean {
  return loadFavorites().shops.includes(shopId);
}

export function toggleFavoriteProduct(productId: string): boolean {
  const f = loadFavorites();
  const on = !f.products.includes(productId);
  f.products = on ? [...f.products, productId] : f.products.filter((id) => id !== productId);
  writeJson("favorites", f);
  return on;
}
export function toggleFavoriteShop(shopId: string): boolean {
  const f = loadFavorites();
  const on = !f.shops.includes(shopId);
  f.shops = on ? [...f.shops, shopId] : f.shops.filter((id) => id !== shopId);
  writeJson("favorites", f);
  return on;
}

/* ---------- المتابعة (99) ---------- */

export function loadFollowedShops(): string[] {
  return readJson<string[]>("followed-shops", []);
}
export function isFollowingShop(shopId: string): boolean {
  return loadFollowedShops().includes(shopId);
}
export function toggleFollowShop(shopId: string): boolean {
  const list = loadFollowedShops();
  const on = !list.includes(shopId);
  writeJson("followed-shops", on ? [...list, shopId] : list.filter((id) => id !== shopId));
  return on;
}

/* ---------- التنبيهات الهادئة داخل التطبيق (99/100/114/103) ---------- */

export type AppNotification = {
  id: string;
  kind: "new-product" | "reopened" | "restocked" | "booking-reminder";
  title: string;
  body: string;
  at: number;
  read: boolean;
};

export function loadNotifications(): AppNotification[] {
  return readJson<AppNotification[]>("notifications", []);
}

/** يضيف تنبيهاً؛ يرجع null إن كان تنبيه بنفس النوع والعنوان خلال آخر 24 ساعة (منع التكرار). */
export function addNotification(n: Omit<AppNotification, "id" | "at" | "read">): AppNotification | null {
  const list = loadNotifications();
  const item: AppNotification = {
    ...n,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    read: false,
  };
  // منع التكرار: نفس النوع والعنوان خلال آخر 24 ساعة لا يُضاف مرتين.
  // الفرق السالب (تنبيه محفوظ بطابع مستقبلي بعد تصحيح ساعة الجهاز)
  // لا يكبت تنبيهات اليوم حتى الطابع المستقبلي + 24 ساعة (كونان).
  const dup = list.some(
    (x) =>
      x.kind === item.kind &&
      x.title === item.title &&
      item.at - x.at >= 0 &&
      item.at - x.at < 24 * 3600_000,
  );
  if (dup) return null;
  writeJson("notifications", [item, ...list].slice(0, 50));
  return item;
}

export function unreadNotificationCount(): number {
  return loadNotifications().filter((n) => !n.read).length;
}
export function markAllNotificationsRead(): void {
  writeJson(
    "notifications",
    loadNotifications().map((n) => ({ ...n, read: true })),
  );
}
export function clearNotifications(): void {
  writeJson("notifications", []);
}

/** معرّفات المنتجات التي رآها المشتري من قبل (لاكتشاف الجديد في دكان يُتابعه). */
export function loadSeenProductIds(): string[] {
  return readJson<string[]>("seen-products", []);
}
export function recordSeenProductIds(ids: string[]): void {
  const seen = new Set(loadSeenProductIds());
  for (const id of ids) seen.add(id);
  writeJson("seen-products", [...seen].slice(-500));
}

/**
 * يفحص العروض الطازجة مقابل ما رآه المشتري: منتجات جديدة في دكان يُتابعه
 * تولّد تنبيهاً هادئاً واحداً مجمّعاً لكل دكان («دكان X أضاف 3 منتجات جديدة»)
 * لا تنبيهاً لكل منتج. يُستدعى عند تحميل الرئيسية. يرجع عدد التنبيهات الجديدة.
 */
export function checkFollowedShopNewProducts(
  offers: { id: string; name: string; shop: { id: string; name: string } }[],
): number {
  const followed = new Set(loadFollowedShops());
  if (!followed.size) return 0;
  const seen = new Set(loadSeenProductIds());
  const freshByShop = new Map<string, { name: string; ids: string[] }>();
  for (const o of offers) {
    if (!followed.has(o.shop.id) || seen.has(o.id)) continue;
    const cur = freshByShop.get(o.shop.id) ?? { name: o.shop.name, ids: [] };
    cur.ids.push(o.id);
    freshByShop.set(o.shop.id, cur);
  }
  let added = 0;
  const mutedIds = new Set<string>();
  for (const s of freshByShop.values()) {
    const count = s.ids.length;
    const created = addNotification({
      kind: "new-product",
      title: count === 1 ? `منتج جديد في ${s.name}` : `منتجات جديدة في ${s.name}`,
      body:
        count === 1
          ? `أضاف دكان ${s.name} منتجاً جديداً تتابعه.`
          : `أضاف دكان ${s.name} ${count} منتجات جديدة.`,
    });
    if (created) added++;
    // كُتم الإشعار بمنع التكرار (24 ساعة): لا تُسجَّل عروض هذا
    // الدكان مرئية، وإلا ضاع الإشعار نهائياً (كونان 2026-12-17) —
    // تبقى جديدة فيصل إشعارها بعد انتهاء نافذة الكتم.
    else for (const id of s.ids) mutedIds.add(id);
  }
  recordSeenProductIds(offers.map((o) => o.id).filter((id) => !mutedIds.has(id)));
  return added;
}

/* ---------- «نبّهني عندما يفتح» (114) ---------- */

export function loadOpenAlerts(): string[] {
  return readJson<string[]>("open-alerts", []);
}
export function wantsOpenAlert(shopId: string): boolean {
  return loadOpenAlerts().includes(shopId);
}
export function toggleOpenAlert(shopId: string): boolean {
  const list = loadOpenAlerts();
  const on = !list.includes(shopId);
  writeJson("open-alerts", on ? [...list, shopId] : list.filter((id) => id !== shopId));
  return on;
}

/**
 * يفحص الدكاكين الطازجة: دكان كان مغلقاً مؤقتاً وفتح الآن (أو انتهت
 * مدة إغلاقه) وكان المشتري طلب التنبيه عنه يولّد تنبيهاً هادئاً.
 */
export function checkReopenedShops(
  shops: { id: string; name: string; temp_closed?: boolean | null; closed_until?: string | null }[],
  now: number = Date.now(),
): number {
  const wanted = loadOpenAlerts();
  if (!wanted.length) return 0;
  let added = 0;
  const remaining: string[] = [];
  for (const id of wanted) {
    const s = shops.find((x) => x.id === id);
    // تاريخ عودة غير صالح يُعامل كمغلق (D6): لا تنبيه «فتح» لدكان
    // مغلق — موحَّد مع isShopTemporarilyClosed التي تعامل NaN كمغلق.
    const until = s?.closed_until ? Date.parse(s.closed_until) : NaN;
    const stillClosed =
      !!s && !!s.temp_closed && (!s.closed_until || Number.isNaN(until) || until > now);
    if (s && !stillClosed) {
      const created = addNotification({
        kind: "reopened",
        title: `فتح ${s.name}`,
        body: `دكان ${s.name} فتح مجدداً — يمكنك الحجز والتواصل معه الآن.`,
      });
      if (created) {
        added++;
      } else {
        // كُتم التنبيه بمنع التكرار (24 ساعة): يبقى الطلب حتى
        // يُنبَّه فعلاً، وإلا ضاع التنبيه للأبد (كونان 2026-12-16).
        remaining.push(id);
      }
    } else {
      remaining.push(id);
    }
  }
  writeJson("open-alerts", remaining);
  return added;
}

/* ---------- قائمة انتظار عودة التوفر — نسخة المشتري المحلية (100) ---------- */

export function loadWaitlistProductIds(): string[] {
  return readJson<string[]>("waitlist-products", []);
}
export function isOnWaitlist(productId: string): boolean {
  return loadWaitlistProductIds().includes(productId);
}
export function toggleWaitlistProduct(productId: string): boolean {
  const list = loadWaitlistProductIds();
  const on = !list.includes(productId);
  writeJson("waitlist-products", on ? [...list, productId] : list.filter((id) => id !== productId));
  return on;
}

/** عند تحميل منتج كان في قائمة الانتظار وعاد متوفراً: تنبيه هادئ واحد. */
export function checkRestocked(product: { id: string; name: string; stock: number; is_available?: boolean | null }): boolean {
  // (79) عودة التوفر تعني الكمية عادت والمبدّل مفتوح معاً — منتج
  // أُعيد مبدّله إلى «متوفر» وكميته > 0 ينبّه المنتظرين؛ ومبدّل
  // مغلق (ولو بكمية) لا ينبّه لأن الحجز ما زال متوقفاً.
  if (!isProductAvailable(product)) return false;
  if (!isOnWaitlist(product.id)) return false;
  const created = addNotification({
    kind: "restocked",
    title: `عاد «${product.name}» للتوفر`,
    body: `المنتج «${product.name}» متوفر مجدداً — يمكنك حجزه الآن.`,
  });
  // لا حذف من الانتظار إن كُتم التنبيه بمنع التكرار (رجع null):
  // منتج عاد ونفد وأُعيد طلبه ثم عاد خلال 24 ساعة كان يُكتم
  // تنبيهه ويُحذف طلبه معاً فلا تنبيه لاحقاً أبداً (كونان 2026-12-16).
  if (created == null) return false;
  writeJson(
    "waitlist-products",
    loadWaitlistProductIds().filter((id) => id !== product.id),
  );
  return true;
}

/* ---------- الحجوزات — النسخة المحلية للمشتري (81/103/113) ---------- */

export type BookingStatus = "pending" | "confirmed" | "picked_up" | "no_show" | "cancelled";
export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  pending: "بانتظار التأكيد",
  confirmed: "مؤكَّد",
  picked_up: "تم الاستلام",
  no_show: "لم يحضر",
  // (120 — v1.5.12): إلغاء من المشتري أو المالك. القيد في قاعدة
  // البيانات يسمح بها فقط بعد ترحيل v1.5.12 (انظر
  // supabase/migration-v1512-booking-cancel.sql)؛ قبله يرفض الخادم
  // إدخال/تحديث صف بها فيبقى الإلغاء محلياً فقط حتى يُطبَّق الترحيل.
  cancelled: "ملغى",
};

export type LocalBooking = {
  id: string;
  serverId?: string | null;
  /**
   * مفتاح عدم تكرار ثابت للحجز (S2): يساوي id المحلي، ويُرسل كعمود
   * client_key في صف الخادم (قيد UNIQUE). إعادة إدخال الحجز نفسه
   * بعد فشل أول — بإدخال عادي ومعاملة تعارض 23505 كـ «موجود» —
   * لا تكتب فوق الصف أبداً ولا تنشئ مكرراً.
   * حجز قديم من v1.5.9 بلا clientKey (إدخال v1.5.9 لا يحوي
   * client_key أبداً) يُطابَق إرشادياً بصف خادم بـ client_key NULL
   * (product_id + pickup_time + مرشح وحيد) — انظر
   * mergeServerBookingStatuses — لا بمفتاحه، لأن صفاً خادماً قديماً
   * يحمل client_key = id المحلي لا يمكن أن يوجد.
   */
  clientKey?: string | null;
  /**
   * الصف موجود على الخادم لكن معرّفه غير معروف محلياً (S2 — حالة
   * الضيف فقط): إدخال الضيف بلا RETURNING (سياسة القراءة لا تغطي
   * صفوف الضيوف، فـ .select("id") يُسقط الإدخال كله بخرق RLS) ينجح
   * دون أن يعيد id؛ يُعلَّم synced فلا تُعاد محاولته كل زيارة.
   */
  serverSynced?: boolean;
  productId: string;
  productName: string;
  shopId: string;
  shopName: string;
  qty: number;
  unit: string;
  pickupTime: string;
  /**
   * وقت الاستلام الذي أُنشئ به صف الخادم (C v1.5.11 — البند 116):
   * تُسجَّل عند أول إعادة جدولة محلية لحجز يتيم (بلا serverId) —
   * فالصف على الخادم ما زال يحمل هذا الوقت القديم. يُستخدم
   * لمطابقة اليتيم القديم إرشادياً بعد تغيير موعده، ولحارس
   * «الوقت المحلي أحدث» في الدمج. تُمسح عند دفع الموعد للخادم.
   */
  originalPickupTime?: string | null;
  /**
   * الحالة المحلية أحدث من صف الخادم ولم تُدفع إليه بعد (C v1.5.11):
   * تُسجَّل عند تغيير حالة يتيم (بلا serverId) محلياً — مثلاً
   * «تم الاستلام» — فالصفحة لا تستطيع تحديث الخادم بلا معرّف.
   * الدمج يحفظ الحالة المحلية ما دامت العلامة قائمة؛ وتُمسح عند
   * دفع الحالة للخادم بعد الختم.
   */
  statusUnsynced?: boolean;
  /** طابع زمني حقيقي لوقت الاستلام (D1) — يُحسب من التسمية العربية
   * عند إنشاء الحجز؛ التسمية وحدها لا تُحلَّل إلى تاريخ. */
  pickupAt?: number | null;
  status: BookingStatus;
  createdAt: number;
};

export function loadBookings(): LocalBooking[] {
  const list = readJson<LocalBooking[]>("bookings", []);
  return Array.isArray(list) ? list : [];
}

export function saveBooking(b: Omit<LocalBooking, "id" | "createdAt">): LocalBooking {
  // كمية ≤0 لا تُحفظ أبداً (D3) — المتصل يتحقق أولاً برسالة عربية.
  if (!Number.isFinite(b.qty) || b.qty <= 0)
    throw new RangeError("كمية الحجز يجب أن تكون أكبر من صفر");
  // حد أقصى مطلق (N4) — حتى لو تجاوز المتصل فحص الواجهة.
  if (b.qty > MAX_BOOKING_QTY)
    throw new RangeError(`كمية الحجز تتجاوز الحد الأقصى ${MAX_BOOKING_QTY}`);
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const item: LocalBooking = {
    ...b,
    id,
    clientKey: b.clientKey ?? id,
    createdAt: Date.now(),
  };
  writeJson("bookings", [item, ...loadBookings()]);
  return item;
}

/** يكتب قائمة حجوزات كاملة في localStorage (لختم serverId بعد مطابقة/إعادة إدخال S2). */
export function persistBookings(list: LocalBooking[]): void {
  writeJson("bookings", list);
}

/**
 * حمولة حجز جديد من حجز قديم لإعادة الحجز (118 — v1.5.12): نفس
 * المنتج والدكان والكمية والوحدة ووقت الاستلام، لكن الحالة دائماً
 * «بانتظار التأكيد» (إعادة الحجز حجز جديد لا إحياء للقديم — حتى
 * لو كان القديم picked_up أو ملغى). الطابع الزمني يُعاد حسابه من
 * التسمية لحظة إعادة الحجز (pickupTimeToMs) لأن طابع الحجز القديم
 * قد يكون ماضياً؛ وإن تعذّر تحليل التسمية يُحفَظ الطابع القديم.
 * (عيب كونان 2026-12-17: إعادة حجز «اليوم قبل المغرب» بعد 18:00
 * دمشق كانت تنسخ التسمية بينما pickupAt يدوَّر إلى مغرب الغد —
 * «اليوم» في الواجهة وواتساب فوق موعد غدٍ. التسمية تُصحَّح هنا،
 * عند قمع الحجز الجديد الوحيد، إلى «غداً قبل المغرب» فتطابق
 * الموعد المخزّن؛ وواتساب يرسل تسمية الحجز الجديد لا القديم.)
 * saveBooking يمنح الحجز الجديد id/clientKey جديدين، فلا يندمج
 * مع القديم ولا يكتبه فوقه أبداً.
 */
export function newRebookBooking(
  b: LocalBooking,
  now: number = Date.now(),
): Omit<LocalBooking, "id" | "createdAt"> {
  const pickupTime =
    b.pickupTime === "اليوم قبل المغرب" && !availablePickupOptions(now).includes(b.pickupTime)
      ? "غداً قبل المغرب"
      : b.pickupTime;
  return {
    productId: b.productId,
    productName: b.productName,
    shopId: b.shopId,
    shopName: b.shopName,
    qty: b.qty,
    unit: b.unit,
    pickupTime,
    pickupAt: pickupTimeToMs(pickupTime, now) ?? b.pickupAt ?? null,
    status: "pending",
  };
}

/**
 * نتيجة إدخال حجز على الخادم (103/S2) — المسار المسجَّل الوحيد
 * لإنشاء صف حجز، يستخدمه book() في صفحة المنتج وrebook() في
 * «حجوزاتي» معاً فلا يتكرر الكود بينهما:
 * - `{ serverId }`: أُدخل الصف وعاد معرّفه (مشترٍ مسجَّل).
 * - `{ synced: true }`: أُدخل الصف لكن معرّفه غير معروف (ضيف —
 *   الإدخال بلا RETURNING لأن سياسة القراءة لا تغطي صفوف الضيوف،
 *   فـ .select("id") يُسقط الإدخال كله بخرق RLS).
 * - `null`: فشل الإدخال — يبقى الحجز يتيماً محلياً وتُعاد محاولته
 *   عند فتح «حجوزاتي» (S2) بمفتاح عدم التكرار فلا يتكرر الصف.
 * إدخال عادي (لا upsert): تعارض 23505 على client_key يعني الصف
 * موجود أصلاً — وهنا يُرجَع null فيبقى الحجز يتيماً حتى يختمه
 * الدمج/إعادة المحاولة في «حجوزاتي» بمعرّف الصف الموجود، بدل أن
 * يُكتب فوقه شيء أبداً.
 */
export type ServerInsertOutcome = { serverId: string } | { synced: true } | null;

export async function insertBookingRowOnServer(
  b: LocalBooking,
  buyerId: string | null,
): Promise<ServerInsertOutcome> {
  const row = serverBookingInsertRow(b, buyerId);
  if (buyerId) {
    const { data } = await supabase.from("bookings").insert(row).select("id").maybeSingle();
    const id = (data?.id as string | undefined) ?? null;
    return id ? { serverId: id } : null;
  }
  const { error } = await supabase.from("bookings").insert(row);
  return !error ? { synced: true } : null;
}

export function updateBookingStatus(id: string, status: BookingStatus): void {
  writeJson(
    "bookings",
    loadBookings().map((b) => (b.id === id ? { ...b, status } : b)),
  );
}

/** صف حجز كما يرجع من جدول bookings على الخادم (B1). */
export type ServerBookingRow = {
  id: string;
  status: string;
  pickup_time: string | null;
  pickup_at: string | null;
  /** مفتاح عدم التكرار (S2) — لمطابقة حجز محلي يتيم بصف خادم وُجد دونه. */
  client_key?: string | null;
  /**
   * حقول المطابقة الإرشادية لليتيم القديم (S2 — جولة الإصلاح):
   * صف v1.5.9 يحمل client_key = NULL حتماً، فيُطابَق بـ product_id
   * + pickup_time (+ shop_id/qty/buyer_id عند وجودها) مع مرشح وحيد.
   * تُجلب في استعلام «حجوزاتي»؛ غيابها يعني لا مطابقة إرشادية لذلك الصف.
   */
  product_id?: string | null;
  shop_id?: string | null;
  buyer_id?: string | null;
  qty?: number | null;
};

const VALID_BOOKING_STATUSES: readonly BookingStatus[] = ["pending", "confirmed", "picked_up", "no_show", "cancelled"];

function isBookingStatus(value: string): value is BookingStatus {
  return (VALID_BOOKING_STATUSES as readonly string[]).includes(value);
}

/**
 * B1: يدمج حالات/أوقات حجوزات الخادم في القائمة المحلية للمشتري.
 * نقي: لا يكتب في localStorage ولا يغيّر المدخلات.
 * - المطابقة بـ serverId فقط؛ صف خادم بلا حجز محلي لا ينشئ حجزاً وهمياً.
 * - حجز بلا serverId (يتيم S2) يُطابَق بصف خادم يحمل مفتاح عدم
 *   تكراره client_key فيُختم بـ serverId؛ حجز ضيف بلا صف خادم
 *   يبقى محلياً كما هو.
 * - حجز قديم بلا clientKey (من v1.5.9 — إدخاله لا يحوي client_key
 *   أبداً، فصفه على الخادم يحمل client_key = NULL حتماً): يُطابَق
 *   إرشادياً بصف خادم بـ client_key فارغ يحمل product_id نفسه
 *   وpickup_time نفسه (+ shop_id/qty/buyer_id عند وجودها في الصف
 *   وعند تمرير buyerId) — **فقط عند وجود مرشح وحيد**؛ مرشحان أو
 *   أكثر (حجزان متطابقان مثلاً) فلا مطابقة، فيُعاد إدخال اليتيم
 *   كصف جديد (احتياط آمن بدل ختم خاطئ). صف بـ client_key غير
 *   فارغ لا يكون مرشحاً إرشادياً أبداً. حجز له clientKey (من
 *   v1.5.10 فصاعداً) لا يُطابَق إرشادياً أبداً: إدخاله يرسل
 *   client_key دائماً، فصف بـ client_key NULL لا يمكن أن يكون صفه.
 * - الحالة تُستبدل فقط إن كانت إحدى القيم الخمس الصالحة؛ قيمة مجهولة
 *   تُتجاهل (فلا تُخزَّن حالة زائفة أبداً — L13 لهذا المسار).
 * - صف خادم يُطابَق إرشادياً بيتيم قديم واحد في التمريرة الواحدة
 *   فقط (S2-E): متى خُتم صف بيتيم، يُستهلَك فلا يطابق يتيماً آخر
 *   في التمريرة نفسها — يتيمان متطابقان + صف واحد → الأول يُختم
 *   والثاني يبقى يتيماً فتعيد محاولته إدخاله كصف جديد، بدل أن
 *   يُختم الاثنان بنفس serverId فيضيع الثاني عن المالك بصمت.
 * - الحارس نفسه عبر الزيارات (S2-E2): claimed تموت مع التمريرة،
 *   لكن الصفحة تعيد دمج القائمة المحفوظة في كل زيارة وعرض؛ فإذا
 *   فشل إدخال إعادة المحاولة في الزيارة الأولى، كانت الزيارة
 *   الثانية تختم اليتيم الباقي بنفس serverId بشكل دائم. لذا
 *   يُستبعد من المرشحين الإرشاديين أي صف يحمله حجز آخر في
 *   القائمة أصلاً (serverId محفوظ) — حارس مشتق من الحالة
 *   المحفوظة نفسها فيبقى صالحاً عبر الزيارات والعروض، ويصلح
 *   displayList أيضاً. المطابقة الدقيقة بـ serverId/client_key
 *   لا تتأثر: مفتاحا عميل مميزان لا يتشاركان صفاً أبداً.
 * - وقت الاستلام يُستبدل من الخادم عند وجوده (pickup_at بصيغة ISO
 *   تُحوَّل إلى طابع مللي ثانية)؛ وإن لم يكن عند الخادم وقت، تبقى
 *   التسمية/الطابع المحليان.
 * - (C v1.5.11 — البند 116) يتيم أُعيدت جدولته محلياً قبل أول دمج:
 *   معالج الصفحة لا يحدّث الخادم بلا serverId، لكن اليتيم قد يكون
 *   له صف خادم أصلاً (نجح إدخاله الأول وضاع الرد). الدمج القديم
 *   كان يختمه ثم يعيد كتابة الوقت الجديد بالوقت القديم من الصف
 *   (والحالة pending بالمؤكدة) فيضيع التغيير المحلي بصمت. لذا:
 *   (أ) اليتيم القديم يُطابَق إرشادياً بوقته الحالي **أو** بوقته
 *   الأصلي قبل إعادة الجدولة (originalPickupTime) — مع بقاء قاعدة
 *   «مرشح وحيد» على اتحاد المرشحين؛ (ب) إن كان صف الخادم ما زال
 *   يحمل الوقت الأصلي والوقت المحلي يختلف عنه، فالوقت المحلي
 *   أحدث: يُحفظ الوقت والطابع **والحالة** المحلية (إعادة الجدولة
 *   أبطلت التأكيد)، ولا يُعتمد من الصف إلا معرّفه؛ وإن كان الصف
 *   يحمل الوقت الجديد أصلاً (دُفع سابقاً) فالخادم هو الأحدث
 *   وتُعتمد قيمه كالمعتاد. (ج) تغيير حالة محلي على يتيم
 *   (statusUnsynced — مثلاً «تم الاستلام») يُحفظ هو الآخر ولا
 *   يُرجعه الصف إلى قيمته؛ الصفحة تدفع التغييرات المعلَّقة
 *   للخادم بعد الختم (انظر bookings.tsx) فتُمسح العلامتان.
 */
export function mergeServerBookingStatuses(
  list: LocalBooking[],
  rows: ServerBookingRow[],
  buyerId?: string | null,
): LocalBooking[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const byClientKey = new Map(rows.filter((r) => r.client_key).map((r) => [r.client_key as string, r]));
  // المرشحون الإرشاديون لليتامى القدامى: صفوف بـ client_key فارغ فقط.
  const nullKeyRows = rows.filter((r) => !r.client_key);
  // صفوف استُهلكت بمطابقة إرشادية في هذه التمريرة (S2-E): صف خادم
  // يُختم به يتيم واحد فقط، فلا يُطابَق به يتيم ثانٍ في التمريرة نفسها.
  const claimed = new Set<string>();
  // معرّفات خادم تحملها حجوزات في القائمة المحفوظة أصلاً (S2-E2):
  // صف يحمله حجز آخر لا يجوز أن يكون مرشحاً إرشادياً ليتيم — هذا
  // الحارس مشتق من القائمة نفسها فيعبر الزيارات، بخلاف claimed
  // المؤقتة التي تموت مع التمريرة. اليتيم الحالي بلا serverId
  // حتماً في هذا الفرع، فالمجموعة لا تحوي إلا حجوزات أخرى.
  const alreadyStamped = new Set(list.filter((b) => b.serverId).map((b) => b.serverId as string));
  return list.map((b) => {
    // حجز بلا serverId (يتيم S2) يُطابَق بصف خادم يحمل مفتاحه —
    // يحدث إن نجح الإدخال على الخادم وضاع الرد قبل ختم serverId.
    let row = b.serverId ? byId.get(b.serverId) : byClientKey.get(b.clientKey ?? b.id);
    if (!row && !b.serverId && !b.clientKey) {
      // يتيم قديم (بلا clientKey): مطابقة إرشادية بمرشح وحيد فقط —
      // بوقته الحالي أو بوقته الأصلي قبل إعادة جدولة محلية (C).
      const candidates = nullKeyRows.filter(
        (r) =>
          !claimed.has(r.id) &&
          !alreadyStamped.has(r.id) &&
          !!r.product_id &&
          r.product_id === b.productId &&
          !!r.pickup_time &&
          (r.pickup_time === b.pickupTime ||
            (b.originalPickupTime != null && r.pickup_time === b.originalPickupTime)) &&
          (r.shop_id == null || r.shop_id === b.shopId) &&
          (r.qty == null || r.qty === b.qty) &&
          (buyerId == null || r.buyer_id == null || r.buyer_id === buyerId),
      );
      if (candidates.length === 1) {
        const match = candidates[0];
        if (match) {
          row = match;
          claimed.add(match.id);
        }
      }
    }
    if (!row) return b;
    const next = { ...b };
    if (!b.serverId) next.serverId = row.id;
    // (C) صف الخادم ما زال يحمل وقت ما قبل إعادة الجدولة والوقت
    // المحلي يختلف عنه: التغيير المحلي أحدث ولم يُدفع بعد — يُحفظ
    // الوقت والطابع والحالة المحلية، ويُؤخذ من الصف معرّفه فقط.
    // (O1 — v1.5.12): وقت الصف NULL يُعامَل كقديم أيضاً — صف بلا
    // وقت لا يمكن أن يكون أحدث من تغيير محلي؛ قبله كان الدمج يعتمد
    // حالة الصف (مثلاً confirmed) رغم إعادة الجدولة المحلية.
    const staleRowTime =
      b.originalPickupTime != null &&
      (row.pickup_time == null || row.pickup_time === b.originalPickupTime) &&
      b.pickupTime !== row.pickup_time;
    if (isBookingStatus(row.status) && !b.statusUnsynced && !staleRowTime) next.status = row.status;
    if (!staleRowTime) {
      if (row.pickup_time) next.pickupTime = row.pickup_time;
      if (row.pickup_at) {
        const t = Date.parse(row.pickup_at);
        if (!Number.isNaN(t)) next.pickupAt = t;
      }
    }
    return next;
  });
}

/* ---------- S2: حجز محلي يتيم بلا serverId — إعادة إدخال بلا تكرار ---------- */

/** حجوزات محلية بلا serverId ولم يُعلم نجاح إدخالها — فشل إدخالها على الخادم أول مرة. */
export function orphanBookings(list: LocalBooking[]): LocalBooking[] {
  return list.filter((b) => !b.serverId && !b.serverSynced);
}

/** صف الإدخال على الخادم لحجز محلي، بمفتاح عدم التكرار (S2). */
export type ServerBookingInsert = {
  product_id: string;
  shop_id: string;
  buyer_id: string | null;
  product_name: string;
  qty: number;
  unit: string;
  pickup_time: string;
  pickup_at: string | null;
  status: BookingStatus;
  client_key: string;
};

export function serverBookingInsertRow(b: LocalBooking, buyerId: string | null): ServerBookingInsert {
  return {
    product_id: b.productId,
    shop_id: b.shopId,
    buyer_id: buyerId,
    product_name: b.productName,
    qty: b.qty,
    unit: b.unit,
    pickup_time: b.pickupTime,
    pickup_at: typeof b.pickupAt === "number" ? new Date(b.pickupAt).toISOString() : null,
    status: b.status,
    client_key: b.clientKey ?? b.id,
  };
}

/**
 * نتيجة إعادة إدخال حجز يتيم واحد (S2):
 * - `{ serverId }`: أُدخل/وُجد الصف وعاد معرّفه (مشترٍ مسجَّل — RETURNING يعمل).
 * - `{ synced: true }`: أُدخل الصف لكن معرّفه غير معروف (ضيف — الإدخال
 *   بلا RETURNING لأن سياسة القراءة لا تغطي صفوف الضيوف، فـ .select("id")
 *   يُسقط الإدخال كله بخرق RLS؛ انظر product.$productId.tsx).
 * - `{ alreadyExists: true, serverId? }`: الصف موجود أصلاً (تعارض
 *   UNIQUE على client_key — رمز 23505 في الإدخال العادي): لم يُكتب
 *   فوقه شيء أبداً، ومعرّفه معروف عندها يُختم به، وإلا (ضيف بلا
 *   قراءة) يُعلَّم synced. هذه هي النتيجة التي تمنع الخلل 2: إعادة
 *   المحاولة لا تغيّر status ولا أي حقل لصف موجود.
 * - `null`: فشل الإدخال — يبقى الحجز يتيماً للمحاولة التالية.
 */
export type OrphanInsertResult =
  | { serverId: string }
  | { synced: true }
  | { alreadyExists: true; serverId?: string }
  | null;

/**
 * يعيد إدخال الحجوزات اليتيمة على الخادم (S2)، حجزاً حجزاً، ويختم
 * الناجح منها بـ serverId (أو بـ serverSynced للضيف). نقي بالنسبة
 * للقائمة (يعيد قائمة جديدة).
 * - `insert` حقنٌ من المتصل: تستدعي الخادم بـ **إدخال عادي**
 *   (لا upsert — الـ upsert بلا ignoreDuplicates يكتب status
 *   المحلي «pending» فوق صف موجود، فيُرجع تأكيد المالك إلى
 *   «بانتظار التأكيد» بصمت، والضيف بلا أي حماية)؛ تعارض UNIQUE
 *   على client_key ترجعه `{ alreadyExists: true }` (مع serverId
 *   إن عرفه المتصل بجلب الصف) لا خطأً ولا كتابةً فوق الصف.
 *   فشل حجز لا يوقف الباقين، والفاشل يبقى يتيماً للمحاولة التالية.
 * - لا تكرار أبداً ولا كتابة فوق صف موجود: إدخال سبق ونجح على
 *   الخادم (وضاع رده) يُعامل كـ «موجود» فتُختم النسخة المحلية
 *   بمعرّفه لا بصف جديد، وتبقى حالة الصف كما هي.
 * يُستدعى عند فتح «حجوزاتي» (وعندها أيضاً تطابق المطابقة بالـ client_key
 * — والإرشادية لليتيم القديم — أي صف وُجد قبلها). الضيف (buyerId null)
 * يُعاد إدخاله كما أُدخل أول مرة — يراه المالك في «دكاني» وإن لم يره
 * الضيف في «حجوزاتي».
 */
export async function retryOrphanBookings(
  list: LocalBooking[],
  buyerId: string | null,
  insert: (row: ServerBookingInsert) => Promise<OrphanInsertResult>,
): Promise<{ list: LocalBooking[]; retried: number; succeeded: number }> {
  const orphans = orphanBookings(list);
  if (!orphans.length) return { list, retried: 0, succeeded: 0 };
  const stamped = new Map<string, string>();
  const synced = new Set<string>();
  let succeeded = 0;
  for (const b of orphans) {
    try {
      const res = await insert(serverBookingInsertRow(b, buyerId));
      if (res && "serverId" in res) {
        stamped.set(b.id, res.serverId);
        succeeded++;
      } else if (res && "synced" in res) {
        synced.add(b.id);
        succeeded++;
      } else if (res && "alreadyExists" in res) {
        // الصف موجود ولم يُمسّ: اختم بمعرّفه إن عُرف، وإلا علّم synced.
        if (res.serverId) stamped.set(b.id, res.serverId);
        else synced.add(b.id);
        succeeded++;
      }
    } catch {
      // فشل هذا الحجز: يبقى يتيماً للمحاولة التالية.
    }
  }
  if (!stamped.size && !synced.size) return { list, retried: orphans.length, succeeded: 0 };
  return {
    list: list.map((b) => {
      const id = stamped.get(b.id);
      if (id) return { ...b, serverId: id };
      if (synced.has(b.id)) return { ...b, serverSynced: true };
      return b;
    }),
    retried: orphans.length,
    succeeded,
  };
}

/* ---------- O1: تحديث متفائل لذاكرة استعلام «حجوزاتي» ---------- */

/**
 * يطبّق حالة جديدة على صف خادم في ذاكرة الاستعلام (O1) — نقي،
 * يُستخدم داخل qc.setQueryData فتظهر الحالة فوراً بدل انتظار إعادة
 * الجلب، ويُستعاد السابق عند فشل الخادم. لا يغيّر صفوفاً أخرى.
 */
export function applyOptimisticStatus(
  rows: ServerBookingRow[],
  serverId: string,
  status: BookingStatus,
): ServerBookingRow[] {
  return rows.map((r) => (r.id === serverId ? { ...r, status } : r));
}

/** كالسابق لإعادة الجدولة: حالة «بانتظار التأكيد» + الموعد الجديد. */
export function applyOptimisticReschedule(
  rows: ServerBookingRow[],
  serverId: string,
  pickupTime: string,
  pickupAtIso: string | null,
): ServerBookingRow[] {
  return rows.map((r) =>
    r.id === serverId ? { ...r, status: "pending", pickup_time: pickupTime, pickup_at: pickupAtIso } : r,
  );
}

/* ---------- O1 (جولة الإصلاح): الكتابة المحلية المتفائلة لقطةً واستعادة ---------- */

/**
 * يطبّق حالة جديدة على حجز محلي في قائمة (O1) — نقي، نظير
 * applyOptimisticStatus لذاكرة الاستعلام. صفحة «حجوزاتي» تأخذ
 * لقطة للقائمة قبل الكتابة المتفائلة (loadBookings) وتستعيدها
 * بـ persistBookings عند فشل الخادم، فلا تبقى حالة محلية كاذبة
 * بعد إعادة تحميل بلا اتصال.
 */
export function applyLocalStatus(
  list: LocalBooking[],
  id: string,
  status: BookingStatus,
): LocalBooking[] {
  return list.map((b) => {
    if (b.id !== id) return b;
    // (C) حجز مختوم: التغيير يذهب للخادم عبر الصفحة الآن، فأي
    // علامة قديمة تُمسح؛ وعند فشل الخادم تستعيد الصفحة اللقطة
    // (O1) فتعود العلامات. يتيم: التغيير لا يصل الخادم بلا
    // معرّف، فيُعلَّم غير مدفوع ليحفظه الدمج حتى يُدفع بعد الختم.
    if (b.serverId) {
      const next = { ...b, status };
      delete next.statusUnsynced;
      delete next.originalPickupTime;
      return next;
    }
    return { ...b, status, ...(status !== b.status ? { statusUnsynced: true } : {}) };
  });
}

/**
 * كالسابق لإعادة الجدولة محلياً: حالة «بانتظار التأكيد» + الموعد الجديد.
 * (C) يتيم يُعاد جدولته قبل أول دمج: يُسجَّل وقت ما قبل الجدولة
 * (originalPickupTime) عند أول تغيير فعلي للوقت فقط — به يُطابَق
 * صف الخادم القديم ويُعرف أن الوقت المحلي أحدث منه. حجز مختوم:
 * التغيير يذهب للخادم عبر الصفحة الآن فتُمسح العلامات (وعند فشل
 * الخادم تستعيد الصفحة اللقطة فتعود).
 */
export function applyLocalReschedule(
  list: LocalBooking[],
  id: string,
  pickupTime: string,
  pickupAt: number | null,
): LocalBooking[] {
  return list.map((b) => {
    if (b.id !== id) return b;
    if (b.serverId) {
      const next = { ...b, pickupTime, pickupAt, status: "pending" as BookingStatus };
      delete next.statusUnsynced;
      delete next.originalPickupTime;
      return next;
    }
    const changed = pickupTime !== b.pickupTime;
    return {
      ...b,
      pickupTime,
      pickupAt,
      status: "pending" as BookingStatus,
      ...(changed && b.originalPickupTime == null ? { originalPickupTime: b.pickupTime } : {}),
    };
  });
}

/**
 * استعادة حجز واحد فقط من لقطة ما قبل الكتابة المتفائلة عند فشل
 * الخادم (كونان 2026-12-16): كتابة القائمة كاملة من اللقطة كانت
 * تمحو أي تغيير متزامن آخر (حجز جديد أو حالة أخرى) حدث أثناء
 * انتظار الخادم. هنا يُدمج الحجز المستهدف وحده في القائمة الحالية.
 */
export function restoreLocalBooking(
  current: LocalBooking[],
  snapshot: LocalBooking[],
  id: string,
): LocalBooking[] {
  const prev = snapshot.find((b) => b.id === id);
  if (!prev) return current;
  if (!current.some((b) => b.id === id)) return [...current, prev];
  return current.map((b) => (b.id === id ? prev : b));
}

/** كالسابق لصف خادم في ذاكرة الاستعلام: صف واحد فقط يُستعاد. */
export function restoreServerBookingRow(
  current: ServerBookingRow[],
  snapshot: ServerBookingRow[],
  serverId: string,
): ServerBookingRow[] {
  const prev = snapshot.find((r) => r.id === serverId);
  if (!prev) return current;
  if (!current.some((r) => r.id === serverId)) return [...current, prev];
  return current.map((r) => (r.id === serverId ? prev : r));
}

/**
 * وقت الاستلام الحقيقي بالمللي ثانية (D1): الطابع المخزّن أولاً،
 * ثم استنتاج التسمية العربية من تاريخ الإنشاء (حجوزات قديمة بلا
 * طابع — «اليوم بعد ساعة» تعني ساعة بعد إنشائها)، ثم Date.parse
 * كاحتياط أخير لوقت ISO قديم. يرجع null إن تعذّر كل ذلك.
 */
export function resolvePickupTime(
  b: Pick<LocalBooking, "pickupTime" | "pickupAt" | "createdAt">,
): number | null {
  if (typeof b.pickupAt === "number" && Number.isFinite(b.pickupAt)) return b.pickupAt;
  const fromLabel = pickupTimeToMs(b.pickupTime, b.createdAt);
  if (fromLabel != null) return fromLabel;
  const t = Date.parse(b.pickupTime);
  return Number.isNaN(t) ? null : t;
}

/**
 * حجوزات لم يحن موعد استلامها بعد وقريب (خلال ساعتين) — للتذكير الهادئ.
 * بلا قائمة تُقرأ النسخة المحلية؛ وتمرّر صفحة «حجوزاتي» القائمة المدموجة
 * (S1) فيتوقف التذكير عن حجز علّمه المالك «تم الاستلام» أو «لم يحضر»،
 * ويتبع وقت الاستلام المحدَّث من الخادم.
 */
export function upcomingBookingReminders(now: number = Date.now(), list: LocalBooking[] = loadBookings()): LocalBooking[] {
  return list.filter((b) => {
    if (b.status !== "confirmed" && b.status !== "pending") return false;
    const t = resolvePickupTime(b);
    return t != null && t > now && t - now <= 2 * 3600_000;
  });
}

/* ---------- دفتر الديون — محلي فقط (v1.5.14) ---------- */

// الوثيقة كاملة (زبائن + فواتير + دفعات) تحت مفتاح واحد مربوط
// بالمستخدم والدكان: "debts:{userId}:{shopId}". قبل هذا الإصلاح كان
// المفتاح واحداً للجهاز كله، فمن سجّل دخوله بعد صاحب الدفتر على
// الجهاز نفسه رأى دفتره. البيانات على هذا الجهاز فقط ولا تُرسل
// إلى أي خادم أبداً. تسجيل الخروج لا يحذف الدفتر المربوط (حذفه
// يضيّع ديون صاحبه نهائياً لأنه محلي فقط) — العزل بالمفتاح يجعله
// غير مرئي لأي حساب آخر، ويعود لصاحبه عند دخوله مجدداً.

export type DebtsScope = { userId: string; shopId: string };

const LEGACY_DEBTS_KEY = "debts";

export function debtsStorageKey(scope?: DebtsScope): string {
  if (!scope?.userId || !scope?.shopId) return LEGACY_DEBTS_KEY;
  return `debts:${scope.userId}:${scope.shopId}`;
}

function removeJson(key: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(PREFIX + key);
  } catch {
    // تجاهل بصمت.
  }
}

/**
 * يقرأ وثيقة الديون لنطاق (مستخدم+دكان)؛ أي محتوى فاسد أو بصيغة
 * خاطئة يرجع دفتراً فارغاً. ترحيل آمن: إن لم يوجد دفتر مربوط بعد
 * ووُجد الدفتر القديم غير المربوط، يُنقل إلى النطاق الحالي ويُحذف
 * المفتاح القديم — مرة واحدة فقط، فلا يرثه حساب لاحق على الجهاز.
 */
export function loadDebts(scope?: DebtsScope): DebtsDoc {
  const key = debtsStorageKey(scope);
  const raw = readJson<DebtsDoc | null>(key, null);
  if (raw != null) {
    try {
      return validateDebtsDoc(raw);
    } catch {
      return emptyDebtsDoc();
    }
  }
  if (key !== LEGACY_DEBTS_KEY) {
    const legacy = readJson<DebtsDoc | null>(LEGACY_DEBTS_KEY, null);
    if (legacy != null) {
      try {
        const valid = validateDebtsDoc(legacy);
        // لا يُحذف المفتاح القديم إلا بعد كتابة ناجحة مُتحقق منها
        // بالقراءة الراجعة (كونان 2026-12-16): كتابة فاشلة (تخزين
        // ممتلئ/محظور) كانت تحذف الأصل وتضيّع الدفتر نهائياً.
        if (writeJson(key, valid)) {
          const back = readJson<DebtsDoc | null>(key, null);
          let verified = false;
          try {
            verified = back != null && JSON.stringify(validateDebtsDoc(back)) === JSON.stringify(valid);
          } catch {
            verified = false;
          }
          if (verified) removeJson(LEGACY_DEBTS_KEY);
        }
        return valid;
      } catch {
        // دفتر قديم فاسد: لا يُرحَّل ولا يُعرض ولا يُحذف — حذفه
        // يضيّع أي فرصة استرجاع، وبقاؤه لا يعرضه لأي حساب.
      }
    }
  }
  return emptyDebtsDoc();
}

/** يكتب وثيقة ديون كاملة بعد التحقق منها؛ وثيقة غير صالحة مرفوضة قبل أي كتابة. */
export function saveDebts(doc: DebtsDoc, scope?: DebtsScope): DebtsDoc {
  const valid = validateDebtsDoc(doc);
  if (!writeJson(debtsStorageKey(scope), valid)) {
    throw new Error("تعذّر حفظ دفتر الديون — تخزين الجهاز ممتلئ أو محظور");
  }
  return valid;
}

/**
 * يكتب وثيقة ديون كاملة في localStorage. يرجع نجاح الكتابة فعلاً
 * (كونان 2026-12-17): كان يتجاهل نتيجة writeJson فتكذب الواجهة
 * «تم الحفظ» عند تخزين ممتلئ. على المستدعي إبقاء الحالة السابقة
 * وإظهار خطأ صريح عند false.
 */
export function persistDebts(doc: DebtsDoc, scope?: DebtsScope): boolean {
  return writeJson(debtsStorageKey(scope), doc);
}

/** يحذف دفتر نطاق واحد فقط (أو القديم غير المربوط بلا نطاق). */
export function clearDebts(scope?: DebtsScope): void {
  removeJson(debtsStorageKey(scope));
}

/**
 * عند تسجيل الخروج: يُحذف المفتاح القديم غير المربوط إن بقي (حتى لا
 * يرحَّل لحساب آخر)، وتبقى الدفاتر المربوطة معزولة بمفاتيح أصحابها.
 */
export function clearLegacyDebtsOnLogout(): void {
  removeJson(LEGACY_DEBTS_KEY);
}
