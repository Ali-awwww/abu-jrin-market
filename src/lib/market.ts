import { supabase } from "@/integrations/supabase/client";
// Abu Jrin near Al-Safira, Aleppo (not Manbij).
export const VILLAGE_CENTER: [number, number] = [36.0475, 37.4508];
export const VILLAGE_BOUNDS: [[number, number], [number, number]] = [
  [36.0395, 37.4398],
  [36.0555, 37.4618],
];
export const CATEGORIES = [
  { name: "خضار", icon: "🥔", description: "خضار طازجة من دكاكين القرية" },
  { name: "فواكه", icon: "🍎", description: "فواكه طازجة وموسمية" },
  { name: "بقالة", icon: "🛒", description: "مواد البقالة والتموين اليومي" },
  { name: "خبز", icon: "🍞", description: "خبز طازج ومعجنات" },
  { name: "لحوم", icon: "🍖", description: "لحوم طازجة من دكاكين القرية" },
  { name: "ألبان وأجبان", icon: "🧀", description: "ألبان وأجبان طازجة" },
  { name: "بيض", icon: "🥚", description: "بيض طازج" },
  { name: "عسل وزيت زيتون", icon: "🍯", description: "عسل وزيت زيتون من إنتاج القرية" },
  { name: "منظفات", icon: "🧼", description: "منظفات ومواد تنظيف للبيت" },
  { name: "أعلاف ودواجن", icon: "🐔", description: "أعلاف ودواجن" },
  { name: "أدوات بناء", icon: "🧱", description: "أدوات ومواد البناء، مثل الإسمنت والحديد والأدوات اليدوية" },
  { name: "أدوات منزلية", icon: "🍳", description: "أدوات المطبخ والبيت والأواني والأدوات المنزلية" },
  { name: "أخرى", icon: "📦", description: "أي منتج آخر من منتجات القرية لا ينتمي إلى التصنيفات السابقة، ويكتب البائع وصف المنتج عند إضافته" },
] as const;

/** التصنيف بالاسم، أو undefined إن لم يكن موجوداً. */
export function categoryByName(name: string | undefined | null) {
  if (!name) return undefined;
  return CATEGORIES.find((c) => c.name === name);
}

/** وصف التصنيف بالاسم، أو سلسلة فارغة إن لم يكن له وصف. */
export function categoryDescription(name: string | undefined | null) {
  return categoryByName(name)?.description ?? "";
}

// تذكير تجديد صورة المنتج: اختياري تماماً، يظهر للبائع فقط.
// لا يوجد في قاعدة البيانات عمود منفصل لوقت الصورة، لذلك يُستخدم آخر تحديث للمنتج (updated_at)
// مقياساً لعمر الصورة، لأنه يُحدَّث عند كل حفظ للمنتج بما فيه تغيير الصورة.
export const PHOTO_REMINDER_HOURS = 5;
export const PHOTO_REMINDER_SNOOZE_HOURS = 5;

const PHOTO_REMINDER_SNOOZE_KEY = "abu-jrin-photo-reminder-snooze";

/** عمر آخر تحديث للمنتج بالساعات، أو null إن لم يكن معروفاً. */
export function photoAgeHours(updatedAt: string | undefined | null, now: number = Date.now()): number | null {
  if (!updatedAt) return null;
  const t = new Date(updatedAt).getTime();
  if (Number.isNaN(t)) return null;
  return (now - t) / 36e5;
}

/** هل مرّت 5 ساعات على آخر تحديث للمنتج؟ */
export function isPhotoReminderDue(updatedAt: string | undefined | null, now: number = Date.now()): boolean {
  const age = photoAgeHours(updatedAt, now);
  return age != null && age >= PHOTO_REMINDER_HOURS;
}

function readPhotoReminderSnoozes(): Record<string, number> {
  try {
    if (typeof localStorage === "undefined") return {};
    return (JSON.parse(localStorage.getItem(PHOTO_REMINDER_SNOOZE_KEY) ?? "{}") ?? {}) as Record<string, number>;
  } catch {
    return {};
  }
}

/** هل أجّل البائع التذكير لهذا المنتج وما زال التأجيل سارياً؟ */
export function isPhotoReminderSnoozed(productId: string, now: number = Date.now()): boolean {
  const until = readPhotoReminderSnoozes()[productId];
  return typeof until === "number" && until > now;
}

/** أجّل التذكير لهذا المنتج 5 ساعات أخرى. لا يمنع البيع ولا يحذف المنتج. */
export function snoozePhotoReminder(productId: string, now: number = Date.now()): void {
  try {
    if (typeof localStorage === "undefined") return;
    const all = readPhotoReminderSnoozes();
    all[productId] = now + PHOTO_REMINDER_SNOOZE_HOURS * 36e5;
    localStorage.setItem(PHOTO_REMINDER_SNOOZE_KEY, JSON.stringify(all));
  } catch {
    // إن تعذّر التخزين المحلي يبقى التذكير ظاهراً دون أي عقوبة.
  }
}

/** هل يجب إظهار تذكير تجديد الصورة لهذا المنتج الآن؟ (للبائع فقط، وللمنتجات التي لها صورة). */
export function shouldShowPhotoReminder(
  product: { id: string; updated_at?: string | null; photo_url?: string | null },
  now: number = Date.now(),
): boolean {
  if (!product.photo_url) return false;
  return isPhotoReminderDue(product.updated_at, now) && !isPhotoReminderSnoozed(product.id, now);
}

export const UNITS = ["كغ", "قطعة", "ربطة", "لتر", "علبة", "كيس"];

export type Shop = {
  id: string;
  owner_id: string | null;
  name: string;
  owner_name: string;
  phone: string;
  address: string;
  lat: number | null;
  lng: number | null;
  open_time: string;
  close_time: string;
  status: "pending" | "approved" | "rejected";
  is_demo?: boolean;
  // v1.5.9 (101/102): إغلاق مؤقت ولوحة إعلانات — أعمدة جديدة من
  // التهجير 0007؛ قبل تطبيقه حياً تكون undefined فيُعامل الدكان كمفتوح.
  temp_closed?: boolean | null;
  closed_message?: string | null;
  closed_until?: string | null;
  announcement?: string | null;
  created_at?: string;
};
export type Product = {
  id: string;
  shop_id: string;
  name: string;
  category: string;
  description?: string | null;
  unit: string;
  price_syp: number;
  price_usd: number;
  stock: number;
  photo_url: string | null;
  visible: boolean;
  // يأتي من Supabase (select *) ويُحدَّث عند كل حفظ للمنتج، ويُستخدم لعمر الصورة في تذكير التجديد.
  updated_at?: string;
  // v1.5.9 (108/109/93): الحالة وتاريخ الانتهاء والسعر قبل الخصم —
  // أعمدة جديدة من التهجير 0008؛ قبل تطبيقه حياً تكون undefined.
  condition?: "new" | "used" | string | null;
  expiry_date?: string | null;
  old_price_syp?: number | null;
  // v1.5.11 (79): مبدّل التوفر بضغطة واحدة — عمود is_available من
  // تهجير v1.5.11؛ قبل تطبيقه حياً تكون undefined فيُعامل المنتج
  // كمتوفر (السلوك القديم: التوفر = الكمية فقط).
  is_available?: boolean | null;
};
export type Offer = Product & { shop: Shop };

/** Minutes since midnight in the village's time zone. */
export function villageMinutesNow(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Damascus",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}
function toMin(t: string): number {
  const [h = "0", m = "0"] = t.split(":");
  return Number(h) * 60 + Number(m);
}
export function isOpenAt(open: string, close: string, minutes: number): boolean {
  const o = toMin(open);
  const c = toMin(close);
  if (o === c) return true;
  return o < c ? minutes >= o && minutes < c : minutes >= o || minutes < c;
}
export function isShopOpen(s: Pick<Shop, "open_time" | "close_time">, now?: Date) {
  return isOpenAt(s.open_time, s.close_time, villageMinutesNow(now));
}

/**
 * هل الدكان مغلق مؤقتاً (101)؟ مفعّل فقط إن كان temp_closed صحيحاً ولم
 * يحلّ تاريخ العودة بعد — عند حلوله يعود الدكان مفتوحاً تلقائياً بلا
 * تدخل من المالك (تاريخ العودة إلزامي عند التفعيل).
 */
export function isShopTemporarilyClosed(
  s: Pick<Shop, "temp_closed" | "closed_until">,
  now: number = Date.now(),
): boolean {
  if (!s.temp_closed) return false;
  if (!s.closed_until) return true;
  const until = Date.parse(s.closed_until);
  return Number.isNaN(until) || until > now;
}

/**
 * صيغة العدد العربية (D8): 1 مفرد («ساعة»)، 2 مثنى مجرور («ساعتين» —
 * بعد «بعد/قبل» يأتي المثنى مجروراً)، 3–10 جمع قلة («ساعات»)، 11+
 * مفرد («ساعة»: «بعد 15 ساعة» صحيح). تُستخدم في تسميات الانتظار والقِدَم.
 */
export function arabicPlural(n: number, singular: string, dual: string, few: string): string {
  if (n === 1) return singular;
  if (n === 2) return dual;
  if (n >= 3 && n <= 10) return few;
  return singular;
}

/** نص الإغلاق المؤقت الظاهر للمشترين (الرسالة + تاريخ العودة إن وُجد). */
export function tempClosedLabel(s: Pick<Shop, "closed_message" | "closed_until">): string {
  const raw = (s.closed_message ?? "").trim();
  // رسالة قديمة أطول من الحد تُقصّ عند العرض حتى لا تشوّه صفحة الدكان (D5).
  const msg =
    raw.length > CLOSED_MESSAGE_MAX_LENGTH
      ? `${raw.slice(0, CLOSED_MESSAGE_MAX_LENGTH - 1)}…`
      : raw;
  const ret = s.closed_until ? ` — يعود ${s.closed_until.slice(0, 10)}` : "";
  return msg ? `مغلق مؤقتاً: ${msg}${ret}` : `مغلق مؤقتاً${ret}`;
}

/**
 * تفاصيل الإغلاق المؤقت وحدها (الرسالة + العودة) بلا بادئة «مغلق
 * مؤقتاً» — للمواضع التي تعرض الشارة نفسها بجانبها (OpenBadge، نافذة
 * الخريطة) فلا تتكرر العبارة مرتين (كونان 2026-12-19).
 */
export function tempClosedDetail(s: Pick<Shop, "closed_message" | "closed_until">): string {
  const raw = (s.closed_message ?? "").trim();
  const msg =
    raw.length > CLOSED_MESSAGE_MAX_LENGTH
      ? `${raw.slice(0, CLOSED_MESSAGE_MAX_LENGTH - 1)}…`
      : raw;
  const ret = s.closed_until ? `يعود ${s.closed_until.slice(0, 10)}` : "";
  return [msg, ret].filter(Boolean).join(" — ");
}

/** الحد الأقصى لطول رسالة الإغلاق المؤقت — مثل الإعلان (D5). */
export const CLOSED_MESSAGE_MAX_LENGTH = 140;

/** هل رسالة الإغلاق المؤقت صالحة: حتى 140 حرفاً. */
export function isValidClosedMessage(text: string): boolean {
  return text.trim().length <= CLOSED_MESSAGE_MAX_LENGTH;
}

/** نطاقات معروفة تُرفض في الإعلان حتى بلا بروتوكول (D5). */
const KNOWN_LINK_DOMAINS = [
  "wa.me", "t.me", "telegram.me", "facebook.com", "fb.com", "instagram.com",
  "youtube.com", "youtu.be", "tiktok.com", "x.com", "twitter.com",
  "snapchat.com", "threads.net", "goo.gl", "bit.ly", "tinyurl.com",
  "maps.app.goo.gl",
];

/**
 * هل إعلان الدكان صالح: سطر واحد قصير (≤140 حرفاً) بلا روابط.
 * القاعدة (D5): يُرفض أي رابط ببروتوكول (https?://) أو بـ www. أو
 * بنطاق معروف (wa.me / t.me / facebook.com …) أو بأي نطاق بلا بروتوكول
 * (كلمة لاتينية/رقمية فيها نقطة متبوعة بلاحقة، مثل example.com/shop)؛
 * وتُرفض الأسطر المتعددة. نص عربي عادي — حتى بنقطة في آخره — مقبول.
 */
export function isValidAnnouncement(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 140) return false;
  if (/[\r\n]/.test(t)) return false;
  if (/https?:\/\/|www\./i.test(t)) return false;
  // N5: «wa. me» بمسافة (أو محرف صفري) يتجاوز فحص النطاق — تُطبع كل
  // المسافات البيضاء والمحارف الصفرية قبل فحص النطاقات، فلا يمرّ رابط
  // مموّه بمسافة. النص العربي العادي لا يتأثر: لا كلمة لاتينية فيه
  // تتحول إلى نطاق بعد التطبيع.
  const squashed = t.toLowerCase().replace(/[\s\u200b\u200c\u200d\ufeff]+/g, "");
  if (KNOWN_LINK_DOMAINS.some((d) => squashed.includes(d))) return false;
  if (/[a-z0-9-]+\.[a-z]{2,}(\/\S*)?/i.test(squashed)) return false;
  return true;
}
export function hoursLabel(s: Pick<Shop, "open_time" | "close_time">) {
  return `${s.open_time.slice(0, 5)} - ${s.close_time.slice(0, 5)}`;
}

/** ساعة بصيغة HH:MM صالحة (00:00–23:59) — تُستخدم عند تعديل ساعات العمل. */
export function isValidTimeHHMM(t: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
}

export function distanceKm(a: [number, number], b: [number, number]) {
  const R = 6371;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLng = ((b[1] - a[1]) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
export function shopDistance(s: Shop, from: [number, number]): number | null {
  if (s.lat == null || s.lng == null) return null;
  return distanceKm(from, [s.lat, s.lng]);
}
export function formatDistance(km: number | null) {
  if (km == null) return "";
  return km < 1 ? `${Math.round(km * 1000)} متر` : `${km.toFixed(1)} كم`;
}

/** ملي ثانية آخر تحديث للمنتج، أو 0 إن لم يُعرف — فيُعامل كالأقدم. */
function updatedAtMs(o: { updated_at?: string | null }): number {
  const t = Date.parse(o.updated_at ?? "");
  return Number.isNaN(t) ? 0 : t;
}

export function sortOffers(offers: Offer[], by: "price" | "distance" | "newest", from: [number, number]) {
  const copy = [...offers];
  if (by === "price") copy.sort((a, b) => a.price_syp - b.price_syp);
  // «الأحدث»: الأحدث تحديثاً أولاً. updated_at هو الطابع الزمني المتاح
  // (لا created_at في products)؛ أي تعديل للمنتج يعيد رفعه إلى الأعلى،
  // وهذا سلوك مقصود — زر «جدّد منتجي» يستخدمه عمداً.
  else if (by === "newest") copy.sort((a, b) => updatedAtMs(b) - updatedAtMs(a));
  else copy.sort((a, b) => (shopDistance(a.shop, from) ?? 999) - (shopDistance(b.shop, from) ?? 999));
  return copy;
}

/**
 * تطبيع اسم منتج للمقارنة — تطبيع عربي لا «حساسية حالة» (العربية بلا
 * حالة أحرف أصلاً): الألف بأشكالها (أ/إ/آ/ٱ) ← ا، ؤ ← و، ئ ← ي،
 * حذف التشكيل والتطويل، دمج المسافات، وخفض حالة الأحرف اللاتينية.
 * لا يُطبَّع ة ← ه: «مكتبة» و«مكتبه» معنيان مختلفان.
 */
export function normalizeProductName(name: string): string {
  return name
    .trim()
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[\u064B-\u0652\u0670]/g, "")
    .replace(/ـ/g, "")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("ar");
}

/**
 * تطبيع بحث أوسع من تطبيع اسم المنتج: فوقه ة ← ه وى ← ي، لأن الباحث
 * يكتب بالعامية («فاطمه»، «موسي»، «اسمنت») والاسم المخزّن فصيح
 * («فاطمة»، «موسى»، «إسمنت») — بحث حرفي كان يخفي المطابقة (كونان).
 */
export function normalizeArabicSearch(text: string): string {
  return normalizeProductName(text).replace(/ة/g, "ه").replace(/ى/g, "ي");
}

/** عروض بنفس اسم المنتج (بعد التطبيع — بلا حساسية لحالة الأحرف، والسلوك العربي محفوظ)، الأرخص أولاً — أساس مقارنة السعر داخل صفحة المنتج. */
export function sameNameOffers(offers: Offer[], name: string, unit?: string): Offer[] {
  const n = normalizeProductName(name);
  // v1.5.19 (كونان): المقارنة بوحدة المنتج الحالي فقط — سعر الكيس
  // لا يقارَن بسعر الكغ. بلا وحدة محددة يبقى السلوك القديم.
  return offers
    .filter((o) => normalizeProductName(o.name) === n && (unit === undefined || o.unit === unit))
    .sort((a, b) => a.price_syp - b.price_syp);
}
/** v1.5.19 (كونان): أرخص كل (اسم مطبَّع + وحدة) — لا مقارنة عبر الوحدات.
 * v1.5.26 (كونان): المغلق مؤقتاً يُستثنى كالنافد وكما في nearestId —
 * شارة «الأرخص» على منتج لا يمكن حجزه تخفي أرخص دكان مفتوح تالٍ. */
export function cheapestIds(offers: Offer[]): Set<string> {
  const groups = new Map<string, Offer>();
  for (const o of offers) {
    if (!isProductAvailable(o) || isShopTemporarilyClosed(o.shop)) continue;
    const key = normalizeProductName(o.name) + "\u0000" + o.unit;
    const cur = groups.get(key);
    if (!cur || o.price_syp < cur.price_syp) groups.set(key, o);
  }
  return new Set([...groups.values()].map((o) => o.id));
}
export function cheapestId(offers: Offer[]) {
  // الأرخص من المتوفر فقط (79: مبدّل التوفر + الكمية)؛ إن نفد الكل
  // فلا «أرخص» — شارة على منتج نافد تضلّل المشتري (D7). كان الاحتياط
  // يعيد الأرخص من الكل.
  const inStock = offers.filter(isProductAvailable);
  if (!inStock.length) return undefined;
  return inStock.reduce<Offer | null>((m, o) => (!m || o.price_syp < m.price_syp ? o : m), null)?.id;
}

/**
 * «الأرخص اليوم» في الرئيسية: أرخص عرض متوفر لكل منتج — والتجميع
 * بالاسم المطبَّع (O3 — v1.5.12) لا بالاسم الخام: «بطاطا» و«بطاطا »
 * وبألف مختلفة كانت تعطي بطاقتي «أرخص» منفصلتين لنفس المنتج.
 * ومن v1.5.18 (كونان) التجميع بالاسم المطبَّع + الوحدة معاً: السعر
 * لكل وحدة (كغ/قطعة/ربطة/لتر/علبة/كيس)، فمقارنة السعر المطلق بين
 * وحدتين مختلفتين بلا معنى — سكر بسعر كيس كامل أرخص رقمياً من سعر
 * الكغ عند دكان آخر كان يُقدَّم «الأرخص» ويُخفى أرخص الكغ. الآن
 * يظهر أرخص كل وحدة، ولا تبتلع وحدةٌ أخرى.
 * (نُقلت من routes/index.tsx إلى هنا لتُختبَر مباشرة بلا وحدة الصفحة.)
 */
export function cheapestToday(offers: Offer[]): Offer[] {
  const best = new Map<string, Offer>();
  for (const o of offers) {
    // (79) النافد — بالمبدّل أو بالكمية — لا يظهر «الأرخص اليوم».
    // v1.5.26 (كونان): والمغلق مؤقتاً كذلك — لا يمكن حجزه، ويخفي
    // أرخص دكان مفتوح تالٍ (كما في nearestId وcheapestIds).
    if (!isProductAvailable(o) || isShopTemporarilyClosed(o.shop)) continue;
    const key = `${normalizeProductName(o.name)}\u0000${(o.unit ?? "").trim()}`;
    const cur = best.get(key);
    if (!cur || o.price_syp < cur.price_syp) best.set(key, o);
  }
  return [...best.values()];
}
/**
 * «وصل حديثاً» في الرئيسية: الأحدث تحديثاً من القابل للحجز فقط —
 * النافد والمغلق مؤقتاً يُستثنيان قبل القصّ لستة، فلا يأخذان مكان
 * منتج متوفر ولا يظهران بلا شارة (كونان 2026-12-18).
 */
export function newestOffers(offers: Offer[], limit = 6): Offer[] {
  return offers
    .filter((o) => isProductAvailable(o) && !isShopTemporarilyClosed(o.shop))
    .sort((a, b) => updatedAtMs(b) - updatedAtMs(a))
    .slice(0, limit);
}
export function nearestId(offers: Offer[], from: [number, number]) {
  // v1.5.23 (كونان): «الأقرب» هو الأقرب المتوفر فعلاً — النافد
  // (بالمبدّل أو الكمية) والمغلق مؤقتاً يُستثنيان كما في
  // cheapestIds، وإلا أخذا الشارة واختفى أقرب متوفر حقيقي.
  // إن استُثني الكل فلا شارة (undefined).
  let best: { id: string; d: number } | null = null;
  for (const o of offers) {
    if (!isProductAvailable(o) || isShopTemporarilyClosed(o.shop)) continue;
    const d = shopDistance(o.shop, from);
    if (d != null && (!best || d < best.d)) best = { id: o.id, d };
  }
  return best?.id;
}

export const formatSyp = (n: number) => `${Math.round(n).toLocaleString("ar-SY")} ل.س`;
/**
 * سعر الدولار (183 — v1.5.13): يُخفى حين يكون أقل من سنت واحد —
 * الحقل الفارغ يُخزَّن صفراً (my-shop:360) فكان صفره يظهر «$0.00»
 * كأن السعر صفر. لا تحويل ولا سعر صرف هنا إطلاقاً: القيمة يدخلها
 * المالك يدوياً، فالإخفاء عرضٌ فقط. القيم غير الرقمية تُخفى أيضاً.
 */
export const formatUsd = (n: number) => (Number(n) >= 0.01 ? `$${Number(n).toFixed(2)}` : "");
/** هل للمنتج سعر دولار يُعرض (183 — v1.5.13): سنت واحد فأكثر. */
export const hasUsdPrice = (n: number) => Number(n) >= 0.01;

export function intlPhone(phone: string) {
  let d = phone.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  // الجوال السوري العاري (9 أرقام تبدأ بـ9، بلا صفر ولا رمز دولة)
  // يُطبَّع إلى 963… (كونان 2026-12-17): كان 944123456 يصنع بريداً
  // اصطناعياً مختلفاً عن 0944123456 فلا يدخل صاحبه أو ينشئ حسابين.
  if (/^9\d{8}$/.test(d)) d = "963" + d;
  if (d.startsWith("0")) d = "963" + d.slice(1);
  // صفر الجذع بعد رمز الدولة (+963 0944…) يُحذف (كونان 2026-12-16):
  // كان يُخزَّن الرقم بصفر زائد فلا يصل واتساب ولا يطابق صاحبه.
  if (d.startsWith("9630")) d = "963" + d.slice(4);
  return d;
}


export function whatsappLink(phone: string, product: string, unit: string, qty = 2) {
  const msg = `مرحباً، أريد ${qty} ${unit} ${product}، سآتي بعد قليل لأستلمها وأدفع نقداً.`;
  return `https://wa.me/${intlPhone(phone)}?text=${encodeURIComponent(msg)}`;
}

/**
 * رابط تذكير بدين (دفتر الديون — v1.5.14): رسالة مهذبة محايدة إلى
 * واتساب الزبون بالمبلغ المتبقي عليه بالليرة الجديدة. يُعرض الزر
 * فقط حين يكون المستحق أكبر من صفر والهاتف صالحاً.
 */
export function debtReminderLink(phone: string, customerName: string, totalNewLira: number, shopName: string): string {
  const msg = `السلام عليكم ${customerName}، هذا تذكير لطيف من دكان ${shopName}: المبلغ المتبقي عليك ${formatSyp(totalNewLira)}. يمكنك الدفع نقداً عند زيارتك للدكان. شكراً لك.`;
  return `https://wa.me/${intlPhone(phone)}?text=${encodeURIComponent(msg)}`;
}

/**
 * رسالة حجز للاستلام (81): المنتج والكمية ووقت الاستلام، مع تذكير أن
 * الدفع نقد عند الاستلام فقط. يرسلها المشتري عبر واتساب؛ تأكيد المالك
 * يأتي في المحادثة نفسها، والحالة تُسجَّل في جدول bookings (103).
 * الكمية تُطهَّر هنا (D3): غير الرقمية أو ≤0 تصير 1 — لا تصل واتساب
 * كمية 0 أو سالبة أبداً. حد المخزون يُفرض حيث يُعرف (bookingQtyError
 * في صفحة المنتج وإعادة الحجز) لأن هذه الدالة لا تعرف المخزون.
 * الحد الأقصى المطلق (N4) يُفرض هنا أيضاً بالقصّ إلى MAX_BOOKING_QTY.
 */
export function bookingLink(
  phone: string,
  product: string,
  unit: string,
  qty: number,
  pickupTime: string,
): string {
  const q = Number.isFinite(qty) && qty > 0 ? Math.min(qty, MAX_BOOKING_QTY) : 1;
  const msg = `مرحباً، أريد حجز ${q} ${unit} ${product} للاستلام ${pickupTime}، وسأدفع نقداً عند الاستلام. هل الحجز مؤكد؟`;
  return `https://wa.me/${intlPhone(phone)}?text=${encodeURIComponent(msg)}`;
}

/**
 * الحد الأقصى المطلق لكمية الحجز الواحد (N4): بلا حدّ أعلى كان
 * بإمكان مشترٍ حجز آلاف الكيلوغرامات دفعة واحدة (خطأ إدخال أو عبث).
 * 100 وحدة/كغ سقف سخي لسوق قرية (أعلى بكثير من حاجة بيت)، ويُفرض في
 * الواجهة (bookingQtyError) وعند الحفظ (saveBooking) وعند الإرسال
 * (bookingLink يقصّ)، لا في الواجهة وحدها.
 */
export const MAX_BOOKING_QTY = 100;

/**
 * تحقق من كمية الحجز (D3): أكبر من صفر، وبحد المخزون حيث يُعرف،
 * وبحد أقصى مطلق MAX_BOOKING_QTY حتى بلا مخزون معروف (N4).
 * يرجع رسالة خطأ عربية أو null. الكمية العشرية مسموحة (كيلو).
 */
export function bookingQtyError(qty: number, stock: number | null, unit?: string): string | null {
  if (!Number.isFinite(qty) || qty <= 0) return "أدخل كمية أكبر من صفر";
  if (stock != null && qty > stock)
    return `الكمية المتوفرة ${stock}${unit ? ` ${unit}` : ""} فقط — عدّل الكمية`;
  if (qty > MAX_BOOKING_QTY)
    return `الكمية القصوى للحجز الواحد ${MAX_BOOKING_QTY}${unit ? ` ${unit}` : ""} — قسّمها على حجزين إن احتجت أكثر`;
  return null;
}

/**
 * هل إعادة الحجز مسموحة الآن (D2)؟ يرجع رسالة خطأ عربية أو null.
 * يفحص الوجود ثم النفاد ثم الإغلاق المؤقت ثم الكمية — قبل فتح واتساب.
 * (N9: التعليق هنا يوافق ترتيب الكود الفعلي؛ كان يقول «الإغلاق ثم
 * النفاد» خطأً.) المنتج المنتهي (N10) له رسالة مميزة لا العامة،
 * ويُمرَّر عبر حقل expiry_date في العرض أو عبر expired عند غياب العرض
 * (مصفّى من fetchOffers فلا يصل هنا أصلاً).
 */
export function rebookError(
  offer: { stock: number; expiry_date?: string | null; is_available?: boolean | null } | null | undefined,
  shop: Pick<Shop, "temp_closed" | "closed_until" | "closed_message"> | null | undefined,
  qty: number,
  expired = false,
  now: number = Date.now(),
): string | null {
  if (!offer || !shop)
    return expired
      ? "هذا المنتج منتهي الصلاحية — أُزيل من البيع ولا يمكن إعادة حجزه"
      : "تعذّر إعادة الحجز — المنتج أو الدكان غير متاح حالياً";
  if (isProductExpired(offer, now))
    return "هذا المنتج منتهي الصلاحية — أُزيل من البيع ولا يمكن إعادة حجزه";
  if (!isProductAvailable(offer)) return "المنتج نافد حالياً — أُزيل من الحجز، اطلب تنبيهاً عند عودته من صفحته";
  if (isShopTemporarilyClosed(shop, now)) return `${tempClosedLabel(shop)} — لا يمكن إعادة الحجز الآن`;
  if (!Number.isFinite(qty) || qty <= 0) return "كمية هذا الحجز غير صالحة — أعد الحجز من صفحة المنتج";
  if (qty > offer.stock)
    return `الكمية المحجوزة (${qty}) أكبر من المتوفر حالياً (${offer.stock}) — عدّل الكمية من صفحة المنتج`;
  if (qty > MAX_BOOKING_QTY)
    return `الكمية المحجوزة (${qty}) أكبر من الحد الأقصى للحجز الواحد (${MAX_BOOKING_QTY}) — عدّل الكمية من صفحة المنتج`;
  return null;
}

/** خيارات وقت الاستلام المعروضة في نموذج الحجز (نصوص عربية جاهزة للرسالة). */
export const PICKUP_TIME_OPTIONS = [
  "اليوم بعد ساعة",
  "اليوم بعد ساعتين",
  "اليوم قبل المغرب",
  "غداً صباحاً",
  "غداً ظهراً",
] as const;

/* ---------- وقت الاستلام الحقيقي (D1) ---------- */

/** أجزاء التاريخ/الوقت في توقيت القرية (Asia/Damascus) للحظة معطاة. */
function damascusParts(at: number): { year: number; month: number; day: number; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Damascus",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(at));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") % 24, minute: get("minute") };
}

/** إزاحة توقيت دمشق عن UTC بالمللي ثانية عند لحظة معطاة. */
function damascusOffsetMs(at: number): number {
  const p = damascusParts(at);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return asUtc - Math.floor(at / 60000) * 60000;
}

/**
 * يحوّل ساعة حائط في دمشق (سنة/شهر/يوم/ساعة/دقيقة) إلى طابع زمني.
 * يُقارب الإزاحة ثم يصححها بالتكرار (تقارب بعد 2–3 دورات).
 */
function damascusWallToMs(year: number, month: number, day: number, hour: number, minute: number): number {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wallAsUtc - 2 * 3600_000; // تقدير أولي (+2 شتاءً)
  for (let i = 0; i < 3; i++) guess = wallAsUtc - damascusOffsetMs(guess);
  return guess;
}

/**
 * يحوّل تسمية وقت استلام عربية إلى طابع زمني حقيقي (D1).
 * «بعد ساعة/ساعتين» من اللحظة المعطاة؛ «قبل المغرب» = اليوم 18:00
 * بتوقيت دمشق (تقريب ثابت لغروب الشمس في القرية — يتراوح فعلياً
 * بين ~17:00 شتاءً و~19:30 صيفاً، والتذكير نافذته ساعتان فيغطي
 * الفرق)؛ «غداً صباحاً/ظهراً» = 09:00 / 12:00 بتوقيت دمشق.
 * يرجع null لتسمية غير معروفة.
 * (N1/N8: إن تجاوز الوقت 18:00 دمشق، «اليوم قبل المغرب» يدوَّر إلى
 * مغرب الغد بدل طابع ماضٍ — فلا تذكير ميت ولا رسالة واتساب بتسمية
 * منتهية. نموذج الحجز يخفي الخيار أصلاً بعد 18:00 عبر
 * availablePickupOptions؛ التدوير هنا حماية للمسار القديم والاستدعاء
 * المباشر. إعادة الحجز بعد 18:00 تصحّح التسمية نفسها إلى «غداً قبل
 * المغرب» — انظر newRebookBooking — فلا تسمية «اليوم» فوق موعد غدٍ.)
 */
export function pickupTimeToMs(label: string, now: number = Date.now()): number | null {
  if (label === "اليوم بعد ساعة") return now + 3600_000;
  if (label === "اليوم بعد ساعتين") return now + 2 * 3600_000;
  const p = damascusParts(now);
  if (label === "اليوم قبل المغرب") {
    const today = damascusWallToMs(p.year, p.month, p.day, 18, 0);
    if (today > now) return today;
    // تجاوز المغرب: مغرب الغد (Date.UTC يدوّر الشهر/السنة تلقائياً).
    const t = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    return damascusWallToMs(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), 18, 0);
  }
  // غداً: Date.UTC يدوّر الشهر/السنة تلقائياً عند تجاوز آخر الشهر.
  const t = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  if (label === "غداً صباحاً")
    return damascusWallToMs(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), 9, 0);
  if (label === "غداً ظهراً")
    return damascusWallToMs(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), 12, 0);
  // تسمية مشتقة من إعادة الحجز بعد المغرب (ليست خيار نموذج): مغرب
  // الغد 18:00 دمشق دائماً، فتبقى التسمية صادقة عند أي إعادة لاحقة.
  if (label === "غداً قبل المغرب")
    return damascusWallToMs(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), 18, 0);
  return null;
}

/**
 * خيارات وقت الاستلام المتاحة الآن (N8): تُستبعد الخيارات التي صار
 * وقتها ماضياً — عملياً «اليوم قبل المغرب» بعد 18:00 دمشق؛ «بعد
 * ساعة/ساعتين» و«غداً» مستقبلية دائماً. تُستخدم في نموذج الحجز
 * وإعادة الجدولة فلا يُعرض خيار منتهٍ أصلاً.
 */
export function availablePickupOptions(now: number = Date.now()): readonly string[] {
  return PICKUP_TIME_OPTIONS.filter((label) => {
    // «اليوم بعد ساعة/ساعتين» ليلاً يكذبان عند عبور منتصف الليل
    // بتوقيت دمشق (كونان): حجز 23:30 يصير غداً 00:30 والتسمية
    // «اليوم» — يُخفى الخيار عند العبور (قرار معاذ).
    if (label === "اليوم بعد ساعة" || label === "اليوم بعد ساعتين") {
      const p = damascusParts(now);
      const t = pickupTimeToMs(label, now);
      if (t == null) return false;
      const tp = damascusParts(t);
      return tp.year === p.year && tp.month === p.month && tp.day === p.day;
    }
    if (label === "اليوم قبل المغرب") {
      // مغرب اليوم نفسه — لا المدوَّر إلى الغد: بعد 18:00 يُخفى الخيار
      // (التدوير في pickupTimeToMs حماية للمسار القديم فقط).
      const p = damascusParts(now);
      return damascusWallToMs(p.year, p.month, p.day, 18, 0) > now;
    }
    const t = pickupTimeToMs(label, now);
    return t != null && t > now;
  });
}

/* ---------- تاريخ الانتهاء (109) ---------- */

/**
 * يحلّل تاريخ YYYY-MM-DD بصرامة (D4): اليوم يجب أن يوجد فعلاً في
 * الشهر/السنة — «2026-02-30» مرفوض لأن Date.parse يدوّره إلى 2 مارس.
 * يرجع مللي ثانية UTC (كما يعيد Date.parse للتاريخ الصحيح) أو null.
 */
export function parseStrictDateYYYYMMDD(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t;
}

/** هل انتهى المنتج؟ بعد التاريخ لا يُعرض للبيع أبداً (يُخفى من قوائم المشترين). */
export function isProductExpired(p: { expiry_date?: string | null }, now: number = Date.now()): boolean {
  if (!p.expiry_date) return false;
  const t = parseStrictDateYYYYMMDD(p.expiry_date);
  if (t == null) return false;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return t < today.getTime();
}

/** هل قارب المنتج على الانتهاء (خلال 7 أيام ولم ينتهِ بعد)؟ شارة تحذير. */
export function isExpiringSoon(p: { expiry_date?: string | null }, now: number = Date.now()): boolean {
  if (!p.expiry_date || isProductExpired(p, now)) return false;
  const t = parseStrictDateYYYYMMDD(p.expiry_date);
  if (t == null) return false;
  return t - now <= 7 * 24 * 3600_000;
}

/**
 * هل المنتج متوفر فعلاً للحجز (79 — v1.5.11)؟ شرطان معاً: مبدّل
 * التوفر مفتوح (is_available ليس false) والكمية أكبر من صفر.
 * عمود is_available قبل تهجير v1.5.11 يكون undefined فيُعامل
 * كمتوفر — فلا ينقلب منتج قديم إلى «نافد» قبل تطبيق التهجير.
 * إيقاف المبدّل لا يمسّ الكمية أبداً، فإعادته تعيد التوفر كما كان.
 */
export function isProductAvailable(p: { stock: number; is_available?: boolean | null }): boolean {
  return p.is_available !== false && p.stock > 0;
}

/**
 * هل زر «أعد الحجز» نافد لهذا العرض (N1 — v1.5.12)؟ نفس تعريف
 * التوفر في isProductAvailable (المبدّل + الكمية)، لا الكمية وحدها:
 * السطر القديم في bookings.tsx (`offer.stock <= 0`) كان يُبقي الزر
 * مفعّلاً لمنتج أطفأ صاحبه زر «متوفر» مع مخزون > 0. بلا عرض أصلاً
 * (منتج مصفّى من القوائم) يرجع false — للصفحة رسالتها الخاصة لتلك الحالة.
 */
export function isRebookGone(offer: { stock: number; is_available?: boolean | null } | null | undefined): boolean {
  return offer !== undefined && offer !== null && !isProductAvailable(offer);
}

/**
 * فحص المخزون الطازج لحظة الحجز (119 — v1.5.12): يرجع رسالة خطأ
 * عربية أو null. `fresh` هو المنتج كما أُعيد جلبه الآن:
 * - undefined: تعذّرت إعادة القراءة (بلا اتصال) — يُعتمد فحص
 *   المخزون المخزّن الذي سبقه، فلا يُمنع الحجز دون اتصال.
 * - null: المنتج غير موجود أصلاً (أُزيل/أُخفي) — يُرفض.
 * - غير ذلك: النفاد بالمبدّل أو الكمية، ثم حدّ الكمية الطازج.
 * هذا لا يحجز المخزون ولا يخصمه — مشتريان متزامنان تماماً قد
 * يتجاوزان آخر وحدة؛ الحل الكامل خصمٌ عبر دالة خادم (انظر
 * BUILD-1.5.12.md) وهو أكبر من دورة واحدة بلا وصول حي.
 */
export function bookingFreshStockError(
  fresh: { stock: number; is_available?: boolean | null } | null | undefined,
  qty: number,
  unit?: string,
): string | null {
  if (fresh === undefined) return null;
  if (fresh === null) return "هذا المنتج غير متاح حالياً — قد يكون أُزيل من البيع";
  if (!isProductAvailable(fresh)) return "المنتج نافد حالياً — أُزيل من الحجز، اطلب تنبيهاً عند عودته من صفحته";
  return bookingQtyError(qty, fresh.stock, unit);
}

/** هل تاريخ الانتهاء صالح (YYYY-MM-DD حقيقي وليس في الماضي)؟ */
export function isValidExpiryDate(text: string, now: number = Date.now()): boolean {
  const t = parseStrictDateYYYYMMDD(text);
  if (t == null) return false;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return t >= today.getTime();
}

/* ---------- النسخة المحفوظة دون اتصال (92) ---------- */

export type CachedOffers = { at: number; offers: Offer[] };
export type CachedShops = { at: number; shops: Shop[] };

const CACHE_OFFERS_KEY = "abu-jrin-cache-offers";
const CACHE_SHOPS_KEY = "abu-jrin-cache-shops";

/** ختم زمني عربي لقِدَم النسخة المحفوظة («محفوظة قبل 3 ساعات»). */
export function cacheAgeLabel(at: number, now: number = Date.now()): string {
  const mins = Math.max(0, Math.round((now - at) / 60000));
  if (mins < 1) return "محفوظة الآن";
  if (mins < 60) return `محفوظة قبل ${mins} ${arabicPlural(mins, "دقيقة", "دقيقتين", "دقائق")}`;
  const h = Math.round(mins / 60);
  if (h < 24) return `محفوظة قبل ${h} ${arabicPlural(h, "ساعة", "ساعتين", "ساعات")}`;
  const d = Math.round(h / 24);
  return `محفوظة قبل ${d} ${arabicPlural(d, "يوم", "يومين", "أيام")}`;
}

export function saveOffersCache(offers: Offer[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    // الصور لا تُخزَّن دون اتصال — نص وأسعار فقط (تتكامل مع 105).
    const slim = offers.map((o) => ({ ...o, photoSrc: null as string | null }));
    localStorage.setItem(CACHE_OFFERS_KEY, JSON.stringify({ at: Date.now(), offers: slim }));
  } catch {
    // تجاهل بصمت.
  }
}
export function loadOffersCache(): CachedOffers | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(CACHE_OFFERS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedOffers;
    return Array.isArray(parsed.offers) ? parsed : null;
  } catch {
    return null;
  }
}
export function saveShopsCache(shops: Shop[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(CACHE_SHOPS_KEY, JSON.stringify({ at: Date.now(), shops }));
  } catch {
    // تجاهل بصمت.
  }
}
export function loadShopsCache(): CachedShops | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(CACHE_SHOPS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedShops;
    return Array.isArray(parsed.shops) ? parsed : null;
  } catch {
    return null;
  }
}

/* ---------- إحصائيات المالك (111 — 3 أرقام فقط) ---------- */

export type ProductEventKind = "view" | "save" | "contact";

/**
 * يسجّل حدثاً واحداً في جدول product_events (المشاهدات/الحفظ/ضغطات
 * التواصل) — فشل صامت دائماً: لا شبكة أو لا جدول بعدُ لا يكسر التطبيق.
 * المشاهدة تُسجَّل مرة واحدة لكل منتج في الجلسة (الحارس في الصفحة).
 */
export async function recordProductEvent(
  productId: string,
  shopId: string,
  kind: ProductEventKind,
): Promise<void> {
  try {
    await supabase.from("product_events").insert({ product_id: productId, shop_id: shopId, kind });
  } catch {
    // صامت — الإحصائيات ميزة ثانوية لا تستحق إزعاج المشتري.
  }
}
/**
 * رابط دعوة جار عبر واتساب: دعوة عامة لفتح دكان في السوق أو تحميل التطبيق.
 * رابط ثابت بلا مكافآت ولا تتبّع ولا بيانات شخصية — نص قصير فقط.
 */
export function inviteNeighbourLink(): string {
  const msg =
    "سوق قرية أبو جرين: قارن أسعار دكاكين القرية واحجز عبر واتساب واستلم من الدكان بنفسك. افتح دكانك فيه أو حمّل التطبيق: https://apps-showcase.pages.dev";
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}
export function directionsLink(s: Shop) {
  return s.lat != null && s.lng != null
    ? `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address + " أبو جرين")}`;
}
/** يهرّب نصاً يُدرج في HTML (اسم دكان/عنوان في نافذة الخريطة) حتى يُعرض كنص لا كوسوم. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * يهرّب محارف LIKE الخاصة (% و _ و \) في عبارة بحث حتى تُعامل كنص حرفي
 * لا كبدائل — فبدونها يطابق «100%» أي نص فيه «100» متبوعاً بأي شيء.
 * الشرطة المائلة للخلف هي محرف الهروب الافتراضي في LIKE في Postgres.
 */
export function escapeLike(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/**
 * مرشّح OR للبحث في المنتجات: يطابق اسم المنتج أو وصفه أو اسم دكانه.
 * يُمرَّر كما هو إلى ‎.or()‎ في Supabase/PostgREST.
 * الفاصلة والقوسان محارف بنيوية في مرشّح or في PostgREST (الفاصلة فاصل
 * بين المرشّحات)؛ استبدالها بمسافة قبل التهرب حتى لا يُفسَّر البحث خطأً.
 * الفاصلة العربية ، لا تُمسّ — ليست فاصلة ASCII فلا تؤثر في التحليل.
 */
export function searchOrFilter(q: string): string {
  // استعلام فارغ: لا مرشّح نصي أبداً — القائمة العادية بلا فلتر.
  // السابق كان يعيد %...% كمطابق شامل (%%) وهو سلوك مضلل إن شدّدت
  // دلالات البحث يوماً؛ والمستدعي (fetchOffers) يتخطى .or() أصلاً
  // عند فراغ الاستعلام، فهذه السلسلة الفارغة حارس إضافي.
  // القصّ ودمج المسافات بعد الاستبدال: «(بطاطا)» تصير «بطاطا» لا
  // « بطاطا »، وإلا طلب النمط مسافة قبل الاسم وبعده فلا يطابق الاسم
  // الدقيق (عيب كونان 2026-12-17 23:21Z).
  const cleaned = q.replace(/[,()]/g, " ").trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  // متغيرات الهمزة والتاء المربوطة والألف المقصورة (كونان): بحث
  // «اسمنت» يجب أن يطابق منتجاً اسمه «إسمنت» والعكس، وilike حرفي.
  // نولّد صيغ الاستعلام الممكنة (بسقف) ونطابق أيّاً منها في الحقول
  // الثلاثة — بلا عمود مطبَّع على الخادم ولا جلب السوق كله للعميل.
  const variants = arabicSearchVariants(cleaned);
  return variants
    .flatMap((v) => {
      const pattern = `%${escapeLike(v)}%`;
      return [`name.ilike.${pattern}`, `description.ilike.${pattern}`, `shop.name.ilike.${pattern}`];
    })
    .join(",");
}

/**
 * صيغ الاستعلام بتبديل المحارف المتكافئة عند الكتابة العامية، بسقف
 * 16 صيغة حتى لا يتضخم مرشّح OR؛ الأصلية أولاً دائماً. التبديل
 * موضعي حتى لا تتولد صيغ عبثية: الألف بأشكالها في أول الكلمة فقط
 * («اسمنت»/«إسمنت»)، ة/ه وى/ي في آخرها («مدرسه»/«مدرسة»)، وؤ/ئ
 * حيثما وقعتا. التشكيل والتطويل يُحذفان.
 */
export function arabicSearchVariants(q: string): string[] {
  const base = q.replace(/[\u064B-\u0652\u0670ـ]/g, "");
  const chars = [...base];
  const optionsAt = (i: number): string[] => {
    const ch = chars[i]!;
    const wordStart = i === 0 || chars[i - 1] === " ";
    const wordEnd = i === chars.length - 1 || chars[i + 1] === " ";
    if (wordStart && "اأإآ".includes(ch)) return ["ا", "أ", "إ", "آ"];
    if (wordEnd && (ch === "ة" || ch === "ه")) return ["ة", "ه"];
    if (wordEnd && (ch === "ى" || ch === "ي")) return ["ى", "ي"];
    if (ch === "ؤ") return ["ؤ", "و"];
    if (ch === "ئ") return ["ئ", "ي"];
    return [ch];
  };
  let variants = [""];
  for (let i = 0; i < chars.length; i++) {
    const options = optionsAt(i);
    const next: string[] = [];
    for (const v of variants) {
      for (const o of options) {
        next.push(v + o);
        if (next.length >= 64) break;
      }
      if (next.length >= 64) break;
    }
    variants = next;
  }
  const unique = [...new Set([base, ...variants])];
  return unique.slice(0, 16);
}
// Synthetic email, never mailed; domain must resolve in DNS (Supabase validates it).
const SYNTHETIC_EMAIL_DOMAIN = "bgthgxflcrikwbybvebz.supabase.co";
export function phoneToEmail(phone: string) {
  return `${intlPhone(phone)}@${SYNTHETIC_EMAIL_DOMAIN}`;
}

/**
 * بريد حساب قديم سُجّل بالصيغة العارية قبل تطبيع v1.5.25 (944123456@…)
 * — لدخول احتياطي واحد عند فشل الدخول بالصيغة المطبّعة، بنفس كلمة
 * السر ودون إنشاء حساب. يرجع null لغير الجوال السوري (9639 + 8 أرقام).
 */
export function legacyBarePhoneEmail(phone: string): string | null {
  const intl = intlPhone(phone);
  if (!/^9639\d{8}$/.test(intl)) return null;
  return `${intl.slice(3)}@${SYNTHETIC_EMAIL_DOMAIN}`;
}

export async function withPhotoUrls<T extends { photo_url: string | null }>(items: T[]) {
  const paths = items.map((i) => i.photo_url).filter((p): p is string => !!p);
  if (!paths.length) return items.map((i) => ({ ...i, photoSrc: null as string | null }));
  const { data } = await supabase.storage.from("product-photos").createSignedUrls(paths, 3600);
  const map = new Map((data ?? []).map((d) => [d.path, d.signedUrl]));
  return items.map((i) => ({ ...i, photoSrc: (i.photo_url && map.get(i.photo_url)) || null }));
}

/**
 * جدّد منتجاً: يلمس updated_at إلى الآن فيرفع المنتج إلى أعلى قائمة «الأحدث».
 * النطاق: صف المنتج داخل دكانه (.eq("id").eq("shop_id")) مثل setProductVisible؛
 * سياسة RLS تفرض الملكية أيضاً على الخادم.
 * تحديث updated_at صراحةً ممارسة قائمة أصلاً — حفظ المنتج من نموذج التعديل
 * يكتب updated_at في كل حفظ — فهو يمر عبر سياسة التحديث نفسها.
 */
export async function renewProduct(p: { id: string; shop_id: string; updated_at?: string | null }): Promise<{ ok: boolean; error?: string }> {
  // الخادم (0012) يختم updated_at بنفسه ويرفع مرة/24 ساعة كحد أقصى:
  // داخل النافذة ينجح التحديث لكن بلا تقدّم في الطابع، فنقرأ الصف
  // الراجع ونتحقق أن الرفع حدث فعلاً بدل إعلان نجاح كاذب.
  const { data, error } = await supabase
    .from("products")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", p.id)
    .eq("shop_id", p.shop_id)
    .select("updated_at")
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  // صفر صفوف بلا خطأ (data=null من maybeSingle): المنتج حُذف من جلسة
  // أخرى أو صار الدكان pending/rejected فمنعت سياسة التحديث — لم يتغيّر
  // شيء، فلا نجاح كاذب ولا تسجيل تجديد محلي، وليست حالة «جدّدت اليوم».
  if (!data) return { ok: false, error: "product-not-changed" };
  const prev = Date.parse(p.updated_at ?? "");
  const next = Date.parse((data as { updated_at?: string } | null)?.updated_at ?? "");
  if (!Number.isNaN(prev) && !Number.isNaN(next) && next <= prev)
    return { ok: false, error: "renew-too-soon" };
  return { ok: true };
}

const PRODUCT_RENEW_KEY = "abu-jrin-product-renewed";
const RENEW_INTERVAL_MS = 24 * 3600_000;

function readProductRenews(): Record<string, number> {
  try {
    if (typeof localStorage === "undefined") return {};
    return (JSON.parse(localStorage.getItem(PRODUCT_RENEW_KEY) ?? "{}") ?? {}) as Record<string, number>;
  } catch {
    return {};
  }
}

/** هل يمكن تجديد هذا المنتج الآن؟ التجديد المجاني مرة واحدة كل 24 ساعة لكل منتج. */
export function canRenewProduct(productId: string, now: number = Date.now()): boolean {
  const last = readProductRenews()[productId];
  return typeof last !== "number" || now - last >= RENEW_INTERVAL_MS;
}

/**
 * حد التجديد من الخادم نفسه (متابعة v1.5.8 رقم 2): المنتج يحمل updated_at،
 * فإن كان آخر تحديث قبل أقل من 24 ساعة فالتجديد مرفوض — بلا اعتماد على
 * localStorage وحده. localStorage يبقى طبقة إضافية (يعمل حتى قبل أن
 * يصل updated_at الطازج إلى العميل). يرجع null إن كان التجديد مسموحاً،
 * وإلا وقت إتاحة التجديد مجدداً بالمللي ثانية.
 */
export function renewServerBlockedUntil(
  product: { updated_at?: string | null },
  now: number = Date.now(),
): number | null {
  const t = Date.parse(product.updated_at ?? "");
  if (Number.isNaN(t)) return null;
  const next = t + RENEW_INTERVAL_MS;
  return next > now ? next : null;
}

/** نص عربي صادق لموعد إتاحة التجديد مجدداً («بعد 5 ساعات» / «غداً في 09:00»). */
export function renewWaitLabel(nextAtMs: number, now: number = Date.now()): string {
  const diffH = (nextAtMs - now) / 36e5;
  if (diffH <= 0) return "الآن";
  if (diffH < 1) {
    const m = Math.max(1, Math.round((nextAtMs - now) / 60000));
    return `بعد ${m} ${arabicPlural(m, "دقيقة", "دقيقتين", "دقائق")}`;
  }
  if (diffH < 24) {
    const h = Math.round(diffH);
    return `بعد ${h} ${arabicPlural(h, "ساعة", "ساعتين", "ساعات")}`;
  }
  const d = new Date(nextAtMs);
  return `غداً في ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** سجّل تجديد المنتج الآن — يُستدعى بعد نجاح التجديد على الخادم فقط. */
export function markProductRenewed(productId: string, now: number = Date.now()): void {
  try {
    if (typeof localStorage === "undefined") return;
    const all = readProductRenews();
    all[productId] = now;
    localStorage.setItem(PRODUCT_RENEW_KEY, JSON.stringify(all));
  } catch {
    // إن تعذّر التخزين المحلي يبقى الحد غير مفروض على هذا الجهاز؛ الخادم لا يتأثر.
  }
}

/**
 * إظهار/إخفاء منتج في دكان مالكه فقط.
 * النطاق: صف المنتج داخل دكانه (.eq("id").eq("shop_id"))، مثل deleteProduct؛
 * سياسة RLS تفرض الملكية أيضاً على الخادم.
 */
export async function setProductVisible(p: { id: string; shop_id: string }, visible: boolean): Promise<{ ok: boolean; error?: string }> {
  // نقرأ الصفوف المعدّلة فعلاً (.select("id")) مثل decidePendingShop:
  // صفر صفوف بلا خطأ (حُذف المنتج أو منعته سياسة التحديث) فشل صريح
  // «product-not-changed» بدل إعلان نجاح لم يغيّر شيئاً.
  const { data, error } = await supabase.from("products").update({ visible }).eq("id", p.id).eq("shop_id", p.shop_id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "product-not-changed" };
  return { ok: true };
}

/**
 * مبدّل توفر المنتج (79 — v1.5.11): متوفر / نافد بضغطة واحدة.
 * النطاق نفسه كـ setProductVisible (صف المنتج داخل دكانه)، وسياسة
 * RLS «owner updates products» تفرض الملكية على الخادم. يبدّل
 * العمود is_available فقط — الكمية لا تُمسّ، فإعادة التوفر تعيد
 * المنتج كما كان دون إعادة إدخال الكمية.
 */
export async function setProductAvailable(p: { id: string; shop_id: string }, available: boolean): Promise<{ ok: boolean; error?: string }> {
  // كـ setProductVisible: .select("id") وصفر صفوف = فشل صريح
  // «product-not-changed» بدل نجاح كاذب بلا أي تغيير فعلي.
  const { data, error } = await supabase.from("products").update({ is_available: available }).eq("id", p.id).eq("shop_id", p.shop_id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "product-not-changed" };
  return { ok: true };
}
/**
 * حذف منتج من دكان مالكه فقط.
 * النطاق: صف المنتج داخل دكان المالك (.eq("id").eq("shop_id"))، وتفرض سياسة RLS
 * "owner deletes products" الملكية أيضاً على الخادم (الدكان مملوك لـ auth.uid()).
 * بعد نجاح حذف الصف تُحذف صورة المنتج من التخزين (سياسة "owners delete photos"
 * تسمح بذلك للمالك)؛ فشل حذف الصورة لا يلغي حذف المنتج ولا يُظهر خطأً.
 * لا يُحذف أي صف قبل تأكيد الخادم: عند الخطأ يُعاد { ok: false } ويبقى المنتج.
 * فشل حذف الصورة يُسجَّل كتحذير (console.warn) مع معرّف المنتج ومسار الصورة حتى لا تبقى صور يتيمة صامتة.
 */
export async function deleteProduct(p: { id: string; shop_id: string; photo_url: string | null }): Promise<{ ok: boolean; error?: string }> {
  // نقرأ الصفوف المحذوفة فعلاً (.select("id")): صفر صفوف بلا خطأ يعني
  // أن الصف لم يُحذف (حُذف من جلسة أخرى أو منعته السياسة) — فشل صريح
  // «product-not-changed»، ولا تُحذف الصورة من التخزين أبداً قبل تأكد
  // حذف الصف، وإلا بقي منتج حي بلا صورة.
  const { data, error } = await supabase.from("products").delete().eq("id", p.id).eq("shop_id", p.shop_id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "product-not-changed" };
  if (p.photo_url) {
    const { error: photoError } = await supabase.storage.from("product-photos").remove([p.photo_url]);
    if (photoError) {
      // الصورة اليتيمة: المنتج حُذف فعلاً ولا يُلغى حذفه ولا يُظهر خطأً للمستخدم؛
      // التحذير في السجل وحده حتى تظهر الصور اليتيمة في التخزين.
      console.warn("تعذّر حذف صورة المنتج بعد حذف صفه:", p.id, p.photo_url, photoError.message);
    }
  }
  return { ok: true };
}

/**
 * قرار المشرف في دكان بانتظار الموافقة: موافقة أو رفض.
 * الحارس: التحديث مقيّد بالمعرّف وبشرط status='pending' معاً، فهو
 * تحديث ذرّي واحد — من قائمة قديمة (تبويب ثانٍ أو مشرف آخر سبق
 * بالقرار) لا يستطيع الرفض قلب دكان معتمد إلى مرفوض ولا العكس.
 * نقرأ الصفوف المعدّلة فعلاً (.select("id")): صفر صفوف يعني أن
 * الحالة تغيّرت قبل هذا القرار، فيرجع error="already-decided"
 * بدل إعلان نجاح كاذب، والمستدعي يعرض رسالة صادقة ويحدّث القائمة.
 * سياسة "admin reads all shops" تتيح للمشرف رؤية الصف بعد القرار
 * أياً كانت حالته الجديدة، فالصف الراجع دليل تعديل فعلي.
 */
export async function decidePendingShop(
  id: string,
  decision: "approved" | "rejected",
): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase
    .from("shops")
    .update({ status: decision })
    .eq("id", id)
    .eq("status", "pending")
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "already-decided" };
  return { ok: true };
}

export async function fetchOffersPage(filter: {
  q?: string | undefined;
  category?: string | undefined;
  // صفحة صريحة الحجم (مساعد السوق): معها تُرتَّب الأرخص أولاً،
  // وoffset يبدأ الصفحة التالية من حيث انتهت السابقة.
  limit?: number | undefined;
  offset?: number | undefined;
}): Promise<{ offers: Awaited<ReturnType<typeof withPhotoUrls<Offer>>>; rawCount: number }> {
  let query = supabase.from("products").select("*, shop:shops!inner(*)").eq("visible", true);
  // البحث يطابق اسم المنتج أو وصفه أو اسم الدكان،
  // ومحارف LIKE الخاصة في العبارة مهرّبة فلا تعمل كبدائل.
  // استعلام فارغ = قائمة عادية بلا فلتر نصي. وبحث يفرغ بعد التنظيف
  // (فاصلة ASCII وحدها مثلاً) لا يُمرَّر إلى .or() أصلاً — سلسلة فارغة
  // هناك مرشّح بلا معنى (عيب كونان 2026-12-17 23:21Z).
  const orFilter = filter.q ? searchOrFilter(filter.q) : "";
  if (orFilter) query = query.or(orFilter);
  if (filter.category) query = query.eq("category", filter.category);
  if (filter.limit) {
    const offset = filter.offset ?? 0;
    // ترتيب ثابت عبر الصفحات: السعر ثم المعرّف، فلا يتكرر عرض ولا
    // يضيع بين صفحتين عند تساوي الأسعار. range شامل الطرفين.
    query = query
      .order("price_syp", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + filter.limit - 1);
  }
  const { data, error } = await query;
  if (error) throw error;
  // rawCount قبل استبعاد المنتهية: صفحة كاملة كلها منتهية ترجع
  // offers فارغة لكنها ليست نهاية السوق — من يتصفح الصفحات
  // (المساعد) يحتاج العدد الخام ليعرف أن هناك صفحة تالية.
  const rawCount = (data as unknown[]).length;
  const offers = (await withPhotoUrls(data as unknown as Offer[]))
    // منتج منتهٍ لا يُعرض للبيع أبداً (109) — المالك ما زال يراه في «دكاني».
    .filter((o) => !isProductExpired(o));
  // الكاش نسخة السوق الكاملة لوقت انقطاع الاتصال: جلب مرشّح أو محدود
  // (بحث، مساعد) لا يطمسها بمجموعة جزئية تبدو كأنها السوق كله.
  if (!filter.q?.trim() && !filter.category && !filter.limit) saveOffersCache(offers);
  return { offers, rawCount };
}

export async function fetchOffers(filter: {
  q?: string | undefined;
  category?: string | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}) {
  return (await fetchOffersPage(filter)).offers;
}

/**
 * عروض بمعرفاتها للمفضلة (كونان): بلا استبعاد المنتهية — المحفوظ
 * المنتهي يظهر بشارة «منتهٍ» بدل أن يختفي وتقول الصفحة «لا منتجات
 * محفوظة». المخفي/المحذوف لا يرجع أصلاً (RLS) فيُحسب غير متاح.
 */
export async function fetchOffersByIds(ids: string[]): Promise<Offer[]> {
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from("products")
    .select("*, shop:shops!inner(*)")
    .in("id", ids);
  if (error) throw error;
  const offers = await withPhotoUrls(data as unknown as Offer[]);
  const byId = new Map(offers.map((o) => [o.id, o]));
  return ids.flatMap((id) => {
    const o = byId.get(id);
    return o ? [o as Offer] : [];
  });
}

/** تجديد رابط صورة موقّع منتهٍ (كونان): رابط جديد ساعة، أو null. */
export async function renewSignedPhotoUrl(path: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.storage
      .from("product-photos")
      .createSignedUrl(path, 3600);
    if (error) return null;
    return data?.signedUrl ?? null;
  } catch {
    return null;
  }
}
/**
 * اختيار دكان المالك حتمياً عند وجود أكثر من صف لنفس المالك (تسجيل
 * من جهازين قبل قيد الفرادة — كونان): المعتمد أولاً ثم الأقدم إنشاءً
 * ثم المعرّف، فلا يرمي maybeSingle ويقفل «دكاني» نهائياً.
 */
export function pickMyShop(shops: Shop[]): Shop | null {
  if (!shops.length) return null;
  return [...shops].sort((a, b) => {
    const rank = (x: Shop) => (x.status === "approved" ? 0 : x.status === "pending" ? 1 : 2);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const ca = a.created_at ?? "";
    const cb = b.created_at ?? "";
    if (ca !== cb) return ca < cb ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0]!;
}

export async function fetchShops() {
  const { data, error } = await supabase.from("shops").select("*").eq("status", "approved").order("name");
  if (error) throw error;
  const shops = data as Shop[];
  saveShopsCache(shops);
  return shops;
}

export async function fetchShop(id: string) {
  const { data, error } = await supabase.from("shops").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data as Shop | null;
}
export async function fetchShopProducts(shopId: string) {
  const { data, error } = await supabase.from("products").select("*").eq("shop_id", shopId).eq("visible", true).order("name");
  if (error) throw error;
  const products = (await withPhotoUrls(data as Product[])).filter((p) => !isProductExpired(p));
  return products;
}
export async function fetchProduct(id: string) {
  const { data, error } = await supabase.from("products").select("*, shop:shops!inner(*)").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [o] = await withPhotoUrls([data as unknown as Offer]);
  return o ?? null;
}
