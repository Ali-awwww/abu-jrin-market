// فحص التحديث داخل التطبيق.
//
// يجلب آخر إصدار منشور من:
// https://apps-showcase.pages.dev/api/latest
// ويقارنه بالإصدار الحالي رقمياً جزءاً بجزء.
// أي فشل في الفحص (لا إنترنت، انتهاء المهلة، رد سيئ) يفشل بصمت
// ويرجع null ولا يوقف التطبيق أبداً.

/**
 * الإصدار الحالي للتطبيق (132 — v1.5.13): يُشتق من package.json —
 * يُحقَن وقت البناء عبر Vite `define` (__APP_VERSION__، انظر
 * vite.config.ts وvitest.config.ts)، فرفع واحد في package.json
 * يكفي ولا نص إصدار مكتوب يدوياً هنا. لا تستورد package.json في
 * كود العميل إطلاقاً: هذا يضمّ الملف كله في حزمة التطبيق.
 */
declare const __APP_VERSION__: string;
export const CURRENT_VERSION = __APP_VERSION__;

/** اسم المستودع كما يظهر في واجهة آخر الإصدارات. */
export const REPO_NAME = "abu-jrin-market";

const LATEST_URL = "https://apps-showcase.pages.dev/api/latest";

/** مهلة طلب الفحص: 30 ثانية. */
const CHECK_TIMEOUT_MS = 30000;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const LAST_CHECK_KEY = "abu-jrin-market:last-update-check";
const DISMISSED_KEY = "abu-jrin-market:update-dismissed";

export interface LatestRelease {
  repo: string;
  tag: string;
  apkUrl: string;
  body: string;
}

export interface UpdateInfo {
  /** الإصدار الجديد بدون حرف v في البداية، مثل "1.5.1". */
  version: string;
  tag: string;
  apkUrl: string;
  /** سطر واحد قصير من الجديد في هذا الإصدار. */
  whatsNew: string;
}

/** يزيل حرف v من بداية الإصدار والمسافات الزائدة. */
export function normalizeVersion(version: string): string {
  return version.trim().replace(/^[vV]/, "").split("+")[0]?.trim() ?? "";
}

function parseVersionParts(version: string): number[] {
  return normalizeVersion(version)
    .split(".")
    .map((part) => {
      const n = Number.parseInt(part, 10);
      return Number.isNaN(n) ? 0 : n;
    });
}

/**
 * مقارنة رقمية جزءاً بجزء: 1.5.10 أكبر من 1.5.9،
 * و1.5 تساوي 1.5.0. ترجع 1 أو -1 أو 0.
 * لا تقارن النصوص حرفياً أبداً.
 */
export function compareVersions(a: string, b: string): number {
  const aParts = parseVersionParts(a);
  const bParts = parseVersionParts(b);
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i++) {
    const aPart = aParts[i] ?? 0;
    const bPart = bParts[i] ?? 0;
    if (aPart > bPart) return 1;
    if (aPart < bPart) return -1;
  }
  return 0;
}

/** هل الإصدار `latest` أحدث من الإصدار `current`؟ */
export function isNewerVersion(latest: string, current: string): boolean {
  return compareVersions(latest, current) > 0;
}

/** أول سطر مفيد من ملاحظات الإصدار، مختصراً في سطر واحد. */
export function firstNewsLine(body: string): string {
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  for (const line of lines) {
    // تجاهل عناوين ماركداون مثل "## الجديد"
    if (line.startsWith("#")) continue;
    // إزالة بادئة رأس الإصدار مثل "v1.5.1 — " إن وجدت
    const withoutHeader = line.replace(/^[vV]?\d+(?:\.\d+)*\s*[-—–:]\s*/, "");
    const text = (withoutHeader.length > 0 ? withoutHeader : line)
      .replace(/^[-*]\s+/, "")
      .trim();
    if (text.length === 0) continue;
    // قصّ على حدود نقاط الترميز لا وحدات UTF-16 (كونان): slice(0,90)
    // كان قد ينتهي بنصف إيموجي فيظهر حرفاً مكسوراً في بطاقة التحديث.
    const chars = [...text];
    return chars.length > 90 ? `${chars.slice(0, 90).join("").trimEnd()}…` : text;
  }
  return "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * يستخرج عنصر هذا المستودع من رد الواجهة، أو null إن كان الرد سيئاً
 * أو المستودع غائباً منه. شكل الرد الحي: `latest` كائن واحد و`apps`
 * مصفوفة (الشكل القديم: `latest` مصفوفة) — يُقبل الشكلان.
 * وسم غير رقمي (كونان 2026-12-16) لا يُرفض كخطأ: يُعاد كما هو
 * فيظهر «إصدارك هو الأحدث» لا رسالة تعذّر التحقق؛ والوسم الرقمي
 * (JSON number) يُحوَّل نصاً. رابط APK يُشترط فقط لوسم فيه رقم.
 */
export function isOfficialApkUrl(url: string, tag?: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.hostname !== "github.com") return false;
    // المسار بالضبط: /Ali-awwww/<repo>/releases/download/<tag>/<file>.apk
    // مقطع الوسم يجب أن يطابق tag المعلن وامتداد الملف .apk
    // (كونان 2026-12-17): رابط إصدار آخر أو ملف غير APK يُرفض.
    const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (parts.length !== 6) return false;
    const [owner, repo, releases, download, urlTag, file] = parts;
    if (owner !== "Ali-awwww" || repo !== REPO_NAME || releases !== "releases" || download !== "download") return false;
    if (!file!.toLowerCase().endsWith(".apk")) return false;
    if (tag !== undefined && urlTag !== tag) return false;
    return true;
  } catch { return false; }
}

export function parseLatest(data: unknown): LatestRelease | null {
  if (!isRecord(data)) return null;
  const candidates: unknown[] = [];
  const latest = data["latest"];
  if (Array.isArray(latest)) candidates.push(...latest);
  else if (isRecord(latest)) candidates.push(latest);
  const apps = data["apps"];
  if (Array.isArray(apps)) candidates.push(...apps);
  if (candidates.length === 0) return null;
  for (const item of candidates) {
    if (!isRecord(item)) continue;
    if (item["repo"] !== REPO_NAME) continue;
    const rawTag = item["tag"];
    const tag =
      typeof rawTag === "string"
        ? rawTag.trim()
        : typeof rawTag === "number" && Number.isFinite(rawTag)
          ? String(rawTag)
          : "";
    const apkUrl = item["apkUrl"];
    const hasDigit = /\d/.test(tag);
    // v1.5.19 (كونان): رابط APK رسمي فقط — https ومضيف GitHub ومسار
    // إصدارات هذا المستودع؛ http أو أي مضيف آخر يُرفض كلياً.
    if (hasDigit && (typeof apkUrl !== "string" || !isOfficialApkUrl(apkUrl, tag))) return null;
    const body = item["body"];
    return {
      repo: REPO_NAME,
      tag,
      apkUrl: typeof apkUrl === "string" ? apkUrl : "",
      body: typeof body === "string" ? body : "",
    };
  }
  return null;
}

/**
 * يجلب آخر إصدار منشور لهذا المستودع.
 * أي فشل (لا إنترنت، انتهاء المهلة، رد سيئ) يرجع null بصمت.
 */
export async function fetchLatestRelease(): Promise<LatestRelease | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  try {
    const response = await fetch(LATEST_URL, { signal: controller.signal });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    return parseLatest(data);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * يفحص وجود تحديث: يرجع معلومات التحديث إن وُجد إصدار أحدث،
 * وnull في غير ذلك (لا تحديث، أو فشل الفحص).
 * لا يرمي أي خطأ أبداً.
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  try {
    const latest = await fetchLatestRelease();
    if (!latest) return null;
    const version = normalizeVersion(latest.tag);
    if (version.length === 0) return null;
    if (!isNewerVersion(version, CURRENT_VERSION)) return null;
    return {
      version,
      tag: latest.tag,
      apkUrl: latest.apkUrl,
      whatsNew: firstNewsLine(latest.body),
    };
  } catch {
    return null;
  }
}

/** يفتح رابط APK في المتصفح الخارجي. */
export function openApkUrl(apkUrl: string): void {
  try {
    const opened = window.open(apkUrl, "_blank", "noopener,noreferrer");
    if (!opened) {
      const link = document.createElement("a");
      link.href = apkUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.click();
    }
  } catch {
    // لا شيء: زر التحديث لا يوقف التطبيق أبداً.
  }
}

// ——— التخزين المحلي: الفحص مرة في اليوم، و"لا تذكرني اليوم" ———

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // التخزين غير متاح: نكمل بدون حفظ.
  }
}

function todayKey(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** هل مرّ يوم كامل على آخر فحص تلقائي؟ (الفحص اليدوي لا يعتمد على هذا) */
export function shouldAutoCheck(): boolean {
  const raw = readStorage(LAST_CHECK_KEY);
  if (raw === null) return true;
  const last = Number(raw);
  if (Number.isNaN(last)) return true;
  // طابع مستقبلي (ساعة هاتف تقدّمت ثم صُحّحت) لا يعطّل الفحص حتى
  // يمرّ ذلك التاريخ كاملاً (كونان): يُعامل كفحص مستحق الآن.
  if (last > Date.now()) return true;
  return Date.now() - last >= ONE_DAY_MS;
}

/** يسجّل وقت الفحص التلقائي (يُستدعى قبل الجلب حتى عند الفشل). */
export function markAutoChecked(): void {
  writeStorage(LAST_CHECK_KEY, String(Date.now()));
}

/** هل ضغط المستخدم "لا تذكرني اليوم" على هذا الإصدار اليوم؟ */
export function isDismissedToday(version: string): boolean {
  try {
    const parsed: unknown = JSON.parse(readStorage(DISMISSED_KEY) ?? "null");
    if (!isRecord(parsed)) return false;
    return parsed["date"] === todayKey() && parsed["version"] === version;
  } catch {
    return false;
  }
}

/** يخزّن "لا تذكرني اليوم" لتاريخ اليوم وهذا الإصدار فقط. */
export function dismissForToday(version: string): void {
  writeStorage(
    DISMISSED_KEY,
    JSON.stringify({ date: todayKey(), version }),
  );
}
