// التخزين المحلي أولاً: تفضيلات ومفضلة ومتابعة وحجوزات وتنبيهات هادئة.
// كل شيء هنا يعمل دون اتصال ودون خادم؛ الخادم يُستخدم فقط حيث يلزم
// أن يرى الطرف الآخر البيانات (قائمة الانتظار والبلاغات والإحصائيات
// والحجوزات المسجلة — انظر market.ts وملفات الصفحات).
// لا أرقام هواتف ولا بيانات شخصية تُخزَّن هنا أبداً.

import { pickupTimeToMs } from "./market";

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

function writeJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // التخزين ممتلئ أو محظور: الميزة تتوقف بصمت دون كسر التطبيق.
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
export function setComfortableView(value: boolean): void {
  writeBool("comfortable-view", value);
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
  const dup = list.some(
    (x) => x.kind === item.kind && x.title === item.title && item.at - x.at < 24 * 3600_000,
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
  const freshByShop = new Map<string, { name: string; count: number }>();
  for (const o of offers) {
    if (!followed.has(o.shop.id) || seen.has(o.id)) continue;
    const cur = freshByShop.get(o.shop.id) ?? { name: o.shop.name, count: 0 };
    cur.count++;
    freshByShop.set(o.shop.id, cur);
  }
  let added = 0;
  for (const s of freshByShop.values()) {
    const created = addNotification({
      kind: "new-product",
      title: s.count === 1 ? `منتج جديد في ${s.name}` : `منتجات جديدة في ${s.name}`,
      body:
        s.count === 1
          ? `أضاف دكان ${s.name} منتجاً جديداً تتابعه.`
          : `أضاف دكان ${s.name} ${s.count} منتجات جديدة.`,
    });
    if (created) added++;
  }
  recordSeenProductIds(offers.map((o) => o.id));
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
      if (created) added++;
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
export function checkRestocked(product: { id: string; name: string; stock: number }): boolean {
  if (product.stock <= 0 || !isOnWaitlist(product.id)) return false;
  const created = addNotification({
    kind: "restocked",
    title: `عاد «${product.name}» للتوفر`,
    body: `المنتج «${product.name}» متوفر مجدداً — يمكنك حجزه الآن.`,
  });
  writeJson(
    "waitlist-products",
    loadWaitlistProductIds().filter((id) => id !== product.id),
  );
  return created != null;
}

/* ---------- الحجوزات — النسخة المحلية للمشتري (81/103/113) ---------- */

export type BookingStatus = "pending" | "confirmed" | "picked_up" | "no_show";
export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  pending: "بانتظار التأكيد",
  confirmed: "مؤكَّد",
  picked_up: "تم الاستلام",
  no_show: "لم يحضر",
};

export type LocalBooking = {
  id: string;
  serverId?: string | null;
  productId: string;
  productName: string;
  shopId: string;
  shopName: string;
  qty: number;
  unit: string;
  pickupTime: string;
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
  const item: LocalBooking = {
    ...b,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
  };
  writeJson("bookings", [item, ...loadBookings()]);
  return item;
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
};

const VALID_BOOKING_STATUSES: readonly BookingStatus[] = ["pending", "confirmed", "picked_up", "no_show"];

function isBookingStatus(value: string): value is BookingStatus {
  return (VALID_BOOKING_STATUSES as readonly string[]).includes(value);
}

/**
 * B1: يدمج حالات/أوقات حجوزات الخادم في القائمة المحلية للمشتري.
 * نقي: لا يكتب في localStorage ولا يغيّر المدخلات.
 * - المطابقة بـ serverId فقط؛ صف خادم بلا حجز محلي لا ينشئ حجزاً وهمياً،
 *   وحجز بلا serverId (مشترٍ ضيف) يبقى محلياً كما هو.
 * - الحالة تُستبدل فقط إن كانت إحدى القيم الأربع الصالحة؛ قيمة مجهولة
 *   تُتجاهل (فلا تُخزَّن حالة زائفة أبداً — L13 لهذا المسار).
 * - وقت الاستلام يُستبدل من الخادم عند وجوده (pickup_at بصيغة ISO
 *   تُحوَّل إلى طابع مللي ثانية)؛ وإن لم يكن عند الخادم وقت، تبقى
 *   التسمية/الطابع المحليان.
 */
export function mergeServerBookingStatuses(list: LocalBooking[], rows: ServerBookingRow[]): LocalBooking[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return list.map((b) => {
    if (!b.serverId) return b;
    const row = byId.get(b.serverId);
    if (!row) return b;
    const next = { ...b };
    if (isBookingStatus(row.status)) next.status = row.status;
    if (row.pickup_time) next.pickupTime = row.pickup_time;
    if (row.pickup_at) {
      const t = Date.parse(row.pickup_at);
      if (!Number.isNaN(t)) next.pickupAt = t;
    }
    return next;
  });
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
