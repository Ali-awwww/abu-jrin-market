// دفتر الديون (v1.5.14) — منطق نقي فقط: بلا React وبلا Supabase وبلا
// localStorage مباشرةً. كل البيانات على هذا الجهاز فقط ولا تُرسل إلى
// أي خادم أبداً (انظر local.ts). المبالغ بالليرة الجديدة، أعداد صحيحة
// أكبر من صفر، بلا كسور أبداً.

import { formatSyp, intlPhone, parseStrictDateYYYYMMDD } from "./market";

/** 100 ليرة قديمة = 1 ليرة جديدة (المرسوم 293 لعام 2025). */
export const OLD_LIRA_PER_NEW = 100;

/** الحد الأقصى لطول اسم الزبون وملاحظة الدين. */
export const DEBT_CUSTOMER_NAME_MAX = 60;
export const DEBT_NOTE_MAX = 140;

export type DebtCustomer = {
  id: string; // نمط saveBooking: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  name: string; // مقصوص الفراغات، غير فارغ، ≤ 60 حرفاً
  phone: string; // مخزَّن بصيغة intlPhone: `963…` فقط
  createdAt: number;
};

export type DebtInvoice = {
  id: string;
  customerId: string; // يجب أن يوجد في customers
  amount: number; // ليرة جديدة، عدد صحيح > 0 فقط — لا كسور أبداً
  date: string; // "YYYY-MM-DD" — تاريخ الدين، لا تاريخ مستقبلي
  enteredOld?: number; // المبلغ الأصلي بالليرة القديمة إن أُدخل بها (للعرض بين قوسين فقط)
  note?: string; // اختياري، ≤ 140 حرفاً
  createdAt: number;
};

export type DebtPayment = {
  id: string;
  customerId: string;
  amount: number; // ليرة جديدة، عدد صحيح > 0، و≤ إجمالي المستحق لحظة الدفع
  date: string; // "YYYY-MM-DD"، لا تاريخ مستقبلي
  createdAt: number;
  allocations: { invoiceId: string; amount: number }[]; // مجموعها == amount دائماً
};

/** المستند الكامل المخزَّن تحت مفتاح localStorage واحد: "debts" (بالبادئة "abu-jrin-"). */
export type DebtsDoc = {
  format: "abu-jrin-debts";
  version: 1;
  customers: DebtCustomer[];
  invoices: DebtInvoice[];
  payments: DebtPayment[];
};

export function emptyDebtsDoc(): DebtsDoc {
  return { format: "abu-jrin-debts", version: 1, customers: [], invoices: [], payments: [] };
}

function newDebtId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** رسالة الرفض الموحدة لملف نسخة احتياطية غير صالح. */
export const INVALID_BACKUP_MESSAGE = "ملف النسخة الاحتياطية غير صالح — لم يتغير أي شيء";

/* ---------- المحوّل: ليرة قديمة ← جديدة ---------- */

/**
 * يحوّل مبلغاً بالليرة القديمة إلى الجديدة (100:1) بالتقريب إلى أقرب
 * عدد صحيح، والنصف إلى الأعلى (Math.round). مبلغ غير صالح مرفوض.
 */
export function toNewLira(oldAmount: number): number {
  if (!Number.isFinite(oldAmount) || oldAmount <= 0)
    throw new RangeError("أدخل مبلغاً أكبر من صفر");
  return Math.round(oldAmount / OLD_LIRA_PER_NEW);
}

/* ---------- التواريخ: «اليوم» هو التاريخ التقويمي المحلي للجهاز ---------- */

/** تاريخ YYYY-MM-DD من تاريخ محلي (للنماذج ولاسم ملف التصدير). */
export function localDateString(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** مللي ثانية UTC لمنتصف ليل التاريخ التقويمي المحلي لـ now. */
export function localMidnightMs(now: number = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * عدد الأيام الكاملة بين تاريخ دين و«اليوم» المحلي: 0 لتاريخ اليوم،
 * وسالب لتاريخ مستقبلي. يُحسب بالتقويم لا بالساعات، فلا يتحرك النطاق
 * عند منتصف الليل بتوقيت دمشق (UTC+3).
 */
export function daysOverdue(date: string, now: number = Date.now()): number {
  const t = parseStrictDateYYYYMMDD(date);
  if (t == null) throw new RangeError("أدخل تاريخاً صحيحاً بصيغة YYYY-MM-DD");
  return Math.floor((localMidnightMs(now) - t) / 86_400_000);
}

/** هل التاريخ في المستقبل بالنسبة لـ «اليوم» المحلي؟ */
export function isFutureDate(date: string, now: number = Date.now()): boolean {
  const t = parseStrictDateYYYYMMDD(date);
  if (t == null) return false;
  return t > localMidnightMs(now);
}

/** يتحقق من تاريخ دين/دفعة: صيغة YYYY-MM-DD حقيقية وليس في المستقبل. */
export function validateDebtDate(date: string, now: number = Date.now()): void {
  if (parseStrictDateYYYYMMDD(date) == null)
    throw new RangeError("أدخل تاريخاً صحيحاً بصيغة YYYY-MM-DD");
  if (isFutureDate(date, now)) throw new RangeError("التاريخ في المستقبل — أدخل تاريخاً حتى اليوم");
}

/* ---------- التأخر ---------- */

/** نطاق التأخر: 0 حديث، 30 متأخر 30+، 60 متأخر 60+، 90 متأخر 90+. */
export type OverdueBand = 0 | 30 | 60 | 90;

export function overdueBand(days: number): OverdueBand {
  if (days >= 90) return 90;
  if (days >= 60) return 60;
  if (days >= 30) return 30;
  return 0;
}

/** شارة النطاق: null للحديث (يُعرض «منذ X يوماً» بدلها). */
export function overdueBandLabel(band: OverdueBand): string | null {
  if (band === 30) return "متأخر 30+ يوماً";
  if (band === 60) return "متأخر 60+ يوماً";
  if (band === 90) return "متأخر 90+ يوماً";
  return null;
}

/** «منذ X يوماً» بصيغة عربية طبيعية: اليوم / يوم / يومين / أيام / يوماً. */
export function daysAgoLabel(days: number): string {
  if (days <= 0) return "اليوم";
  if (days === 1) return "منذ يوم";
  if (days === 2) return "منذ يومين";
  if (days <= 10) return `منذ ${days} أيام`;
  return `منذ ${days} يوماً`;
}

/* ---------- التحقق من المدخلات ---------- */

/** يتحقق من اسم زبون وهاتفه ويرجع نسختهما المطهرة المخزَّنة. */
export function validateCustomer(name: string, phone: string): { name: string; phone: string } {
  const cleanName = name.trim();
  if (!cleanName) throw new RangeError("أدخل اسم الزبون");
  if (cleanName.length > DEBT_CUSTOMER_NAME_MAX)
    throw new RangeError(`اسم الزبون حتى ${DEBT_CUSTOMER_NAME_MAX} حرفاً`);
  const intl = intlPhone(phone);
  if (!/^963\d{9,10}$/.test(intl)) throw new RangeError("أدخل رقم هاتف سوري صحيح");
  return { name: cleanName, phone: intl };
}

/** يتحقق من مبلغ دين/دفعة: عدد صحيح أكبر من صفر. */
export function validateDebtAmount(amount: number): void {
  if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount <= 0)
    throw new RangeError("أدخل مبلغاً صحيحاً أكبر من صفر");
}

/* ---------- العمليات على الوثيقة (كلها نقية: تعيد وثيقة جديدة) ---------- */

export function addCustomer(
  doc: DebtsDoc,
  name: string,
  phone: string,
  now: number = Date.now(),
): { doc: DebtsDoc; customer: DebtCustomer } {
  const clean = validateCustomer(name, phone);
  const customer: DebtCustomer = { id: newDebtId(), ...clean, createdAt: now };
  return { doc: { ...doc, customers: [...doc.customers, customer] }, customer };
}

export function addInvoice(
  doc: DebtsDoc,
  customerId: string,
  amountNew: number,
  date: string,
  opts: { note?: string; enteredOld?: number } = {},
  now: number = Date.now(),
): { doc: DebtsDoc; invoice: DebtInvoice } {
  if (!doc.customers.some((c) => c.id === customerId)) throw new RangeError("الزبون غير موجود");
  validateDebtAmount(amountNew);
  validateDebtDate(date, now);
  if (opts.enteredOld != null) {
    if (!Number.isFinite(opts.enteredOld) || !Number.isInteger(opts.enteredOld) || opts.enteredOld <= 0)
      throw new RangeError("أدخل المبلغ بالليرة القديمة رقماً صحيحاً أكبر من صفر");
    if (toNewLira(opts.enteredOld) !== amountNew)
      throw new RangeError("المبلغ بالليرة الجديدة لا يطابق التحويل من القديمة");
  }
  const note = opts.note?.trim() || undefined;
  if (note != null && note.length > DEBT_NOTE_MAX)
    throw new RangeError(`الملاحظة حتى ${DEBT_NOTE_MAX} حرفاً`);
  const invoice: DebtInvoice = {
    id: newDebtId(),
    customerId,
    amount: amountNew,
    date,
    ...(opts.enteredOld != null ? { enteredOld: opts.enteredOld } : {}),
    ...(note != null ? { note } : {}),
    createdAt: now,
  };
  return { doc: { ...doc, invoices: [...doc.invoices, invoice] }, invoice };
}

/** المتبقي من فاتورة = مبلغها − مجموع التخصيصات عليها. */
export function invoiceRemaining(doc: DebtsDoc, invoiceId: string): number {
  const invoice = doc.invoices.find((i) => i.id === invoiceId);
  if (!invoice) throw new RangeError("الفاتورة غير موجودة");
  const allocated = doc.payments
    .flatMap((p) => p.allocations)
    .filter((a) => a.invoiceId === invoiceId)
    .reduce((s, a) => s + a.amount, 0);
  return invoice.amount - allocated;
}

/** المستحق على زبون = مجموع فواتيره − مجموع دفعاته. */
export function customerOutstanding(doc: DebtsDoc, customerId: string): number {
  const invoiced = doc.invoices
    .filter((i) => i.customerId === customerId)
    .reduce((s, i) => s + i.amount, 0);
  const paid = doc.payments
    .filter((p) => p.customerId === customerId)
    .reduce((s, p) => s + p.amount, 0);
  return invoiced - paid;
}

/** فواتير الزبون غير المسددة بالكامل، مرتبة الأقدم أولاً (التاريخ، ثم الإنشاء، ثم المعرف). */
function unpaidInvoices(doc: DebtsDoc, customerId: string): DebtInvoice[] {
  return doc.invoices
    .filter((i) => i.customerId === customerId && invoiceRemaining(doc, i.id) > 0)
    .sort((a, b) =>
      a.date === b.date
        ? a.createdAt === b.createdAt
          ? a.id < b.id
            ? -1
            : 1
          : a.createdAt - b.createdAt
        : a.date < b.date
          ? -1
          : 1,
    );
}

/**
 * يسجّل دفعة لزبون ويخصّصها من أقدم فاتورة غير مسددة (FIFO): تستهلك
 * الدفعة من الأقدم فالأقدم، وتُسجَّل كل حصة في allocations. الدفعة
 * الأكبر من المستحق مرفوضة — لا رصيد دائن في v1.
 */
export function addPayment(
  doc: DebtsDoc,
  customerId: string,
  amount: number,
  date: string,
  now: number = Date.now(),
): { doc: DebtsDoc; payment: DebtPayment } {
  if (!doc.customers.some((c) => c.id === customerId)) throw new RangeError("الزبون غير موجود");
  validateDebtAmount(amount);
  validateDebtDate(date, now);
  const outstanding = customerOutstanding(doc, customerId);
  if (amount > outstanding) throw new RangeError("المبلغ أكبر من المتبقي على الزبون");
  let left = amount;
  const allocations: { invoiceId: string; amount: number }[] = [];
  for (const inv of unpaidInvoices(doc, customerId)) {
    if (left <= 0) break;
    const take = Math.min(left, invoiceRemaining(doc, inv.id));
    if (take > 0) {
      allocations.push({ invoiceId: inv.id, amount: take });
      left -= take;
    }
  }
  const payment: DebtPayment = { id: newDebtId(), customerId, amount, date, createdAt: now, allocations };
  return { doc: { ...doc, payments: [...doc.payments, payment] }, payment };
}

/** حذف زبون: مسموح فقط حين لا فواتير له إطلاقاً. */
export function deleteCustomer(doc: DebtsDoc, customerId: string): DebtsDoc {
  if (doc.invoices.some((i) => i.customerId === customerId))
    throw new RangeError("لا يمكن حذف زبون له فواتير — احذف فواتيره أولاً");
  return { ...doc, customers: doc.customers.filter((c) => c.id !== customerId) };
}

/** حذف فاتورة: مسموح فقط حين لا تخصيصات عليها (مبلغها المتبقي كامل). */
export function deleteInvoice(doc: DebtsDoc, invoiceId: string): DebtsDoc {
  const hasAllocations = doc.payments.some((p) => p.allocations.some((a) => a.invoiceId === invoiceId));
  if (hasAllocations) throw new RangeError("لا يمكن حذف فاتورة سُدّد منها جزء — احذف الدفعات أولاً");
  return { ...doc, invoices: doc.invoices.filter((i) => i.id !== invoiceId) };
}

/* ---------- التوتالات والترتيب والبحث ---------- */

/** تاريخ أقدم فاتورة غير مسددة لزبون، أو null إن لم يكن عليه دين. */
export function customerOldestUnpaidDate(doc: DebtsDoc, customerId: string): string | null {
  const unpaid = unpaidInvoices(doc, customerId);
  return unpaid.length ? unpaid[0]!.date : null;
}

/** نطاق الزبون = نطاق أقدم فاتورة غير مسددة له. */
export function customerOverdueBand(doc: DebtsDoc, customerId: string, now: number = Date.now()): OverdueBand {
  const oldest = customerOldestUnpaidDate(doc, customerId);
  if (!oldest) return 0;
  return overdueBand(daysOverdue(oldest, now));
}

export type ShopDebtTotals = {
  totalOutstanding: number;
  debtorCount: number;
  overdue30Count: number;
};

export function shopTotals(doc: DebtsDoc, now: number = Date.now()): ShopDebtTotals {
  let totalOutstanding = 0;
  let debtorCount = 0;
  let overdue30Count = 0;
  for (const c of doc.customers) {
    const out = customerOutstanding(doc, c.id);
    if (out > 0) {
      totalOutstanding += out;
      debtorCount++;
      if (customerOverdueBand(doc, c.id, now) >= 30) overdue30Count++;
    }
  }
  return { totalOutstanding, debtorCount, overdue30Count };
}

/** ترتيب قائمة الزبائن: الأشد تأخراً أولاً، ثم تاريخ أقدم دين، ثم الاسم. */
export function sortCustomers(doc: DebtsDoc, now: number = Date.now()): DebtCustomer[] {
  const decorated = doc.customers.map((c) => ({
    c,
    band: customerOverdueBand(doc, c.id, now),
    oldest: customerOldestUnpaidDate(doc, c.id),
  }));
  decorated.sort((x, y) => {
    if (x.band !== y.band) return y.band - x.band;
    if (x.oldest !== y.oldest) {
      if (x.oldest == null) return 1;
      if (y.oldest == null) return -1;
      return x.oldest < y.oldest ? -1 : 1;
    }
    return x.c.name.localeCompare(y.c.name, "ar");
  });
  return decorated.map((d) => d.c);
}

/** بحث نصي محلي بالاسم أو رقم الهاتف (بأي صيغة: محلي أو دولي). */
export function filterCustomers(customers: DebtCustomer[], query: string): DebtCustomer[] {
  const q = query.trim();
  if (!q) return customers;
  const digits = q.replace(/\D/g, "");
  return customers.filter(
    (c) =>
      c.name.includes(q) ||
      (digits !== "" && (c.phone.includes(digits) || c.phone.includes(intlPhone(digits)))),
  );
}

/* ---------- النسخة الاحتياطية: التحقق والتصدير والاستعادة ---------- */

/** سجل بحقول اختيارية مجهولة النوع — للتحقق من وثيقة مستعادة دون أي افتراض عن شكلها. */
type LooseRecord = {
  format?: unknown;
  version?: unknown;
  customers?: unknown;
  invoices?: unknown;
  payments?: unknown;
  id?: unknown;
  name?: unknown;
  phone?: unknown;
  createdAt?: unknown;
  customerId?: unknown;
  amount?: unknown;
  date?: unknown;
  enteredOld?: unknown;
  note?: unknown;
  allocations?: unknown;
  invoiceId?: unknown;
};

function isRecord(v: unknown): v is LooseRecord {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function invalid(): Error {
  return new Error(INVALID_BACKUP_MESSAGE);
}

/**
 * يتحقق من وثيقة ديون كاملة (للاستعادة وللحفظ): أي مخالفة ترفض
 * الوثيقة كلها — ذرّي: الكل أو لا شيء. الشروط السبعة من المواصفة،
 * مع حارس اتساق إضافي واحد: مجموع التخصيصات على فاتورة لا يتجاوز
 * مبلغها أبداً (وإلا صار متبقيها سالباً ففسدت التوتالات).
 */
export function validateDebtsDoc(value: unknown): DebtsDoc {
  if (!isRecord(value)) throw invalid();
  if (value.format !== "abu-jrin-debts" || value.version !== 1) throw invalid();
  if (!Array.isArray(value.customers) || !Array.isArray(value.invoices) || !Array.isArray(value.payments))
    throw invalid();
  const now = Date.now();
  const customerIds = new Set<string>();
  for (const c of value.customers as unknown[]) {
    if (!isRecord(c)) throw invalid();
    if (typeof c.id !== "string" || !c.id) throw invalid();
    if (customerIds.has(c.id)) throw invalid();
    customerIds.add(c.id);
    if (typeof c.name !== "string" || !c.name.trim() || c.name.trim().length > DEBT_CUSTOMER_NAME_MAX)
      throw invalid();
    if (typeof c.phone !== "string" || !/^963\d{9,10}$/.test(c.phone)) throw invalid();
    if (typeof c.createdAt !== "number" || !Number.isFinite(c.createdAt)) throw invalid();
  }
  const invoiceIds = new Map<string, DebtInvoice>();
  for (const i of value.invoices as unknown[]) {
    if (!isRecord(i)) throw invalid();
    if (typeof i.id !== "string" || !i.id) throw invalid();
    if (invoiceIds.has(i.id)) throw invalid();
    if (typeof i.customerId !== "string" || !customerIds.has(i.customerId)) throw invalid();
    if (typeof i.amount !== "number" || !Number.isInteger(i.amount) || i.amount <= 0) throw invalid();
    if (typeof i.date !== "string" || parseStrictDateYYYYMMDD(i.date) == null) throw invalid();
    if (isFutureDate(i.date, now)) throw invalid();
    if (i.enteredOld !== undefined) {
      if (typeof i.enteredOld !== "number" || !Number.isInteger(i.enteredOld) || i.enteredOld <= 0)
        throw invalid();
      if (toNewLira(i.enteredOld) !== i.amount) throw invalid();
    }
    if (i.note !== undefined && (typeof i.note !== "string" || i.note.length > DEBT_NOTE_MAX)) throw invalid();
    if (typeof i.createdAt !== "number" || !Number.isFinite(i.createdAt)) throw invalid();
    invoiceIds.set(i.id, i as unknown as DebtInvoice);
  }
  const paymentIds = new Set<string>();
  for (const p of value.payments as unknown[]) {
    if (!isRecord(p)) throw invalid();
    if (typeof p.id !== "string" || !p.id) throw invalid();
    if (paymentIds.has(p.id)) throw invalid();
    paymentIds.add(p.id);
    if (typeof p.customerId !== "string" || !customerIds.has(p.customerId)) throw invalid();
    if (typeof p.amount !== "number" || !Number.isInteger(p.amount) || p.amount <= 0) throw invalid();
    if (typeof p.date !== "string" || parseStrictDateYYYYMMDD(p.date) == null) throw invalid();
    if (isFutureDate(p.date, now)) throw invalid();
    if (typeof p.createdAt !== "number" || !Number.isFinite(p.createdAt)) throw invalid();
    if (!Array.isArray(p.allocations)) throw invalid();
    let sum = 0;
    for (const a of p.allocations as unknown[]) {
      if (!isRecord(a)) throw invalid();
      if (typeof a.invoiceId !== "string") throw invalid();
      const inv = invoiceIds.get(a.invoiceId);
      if (!inv || inv.customerId !== p.customerId) throw invalid();
      if (typeof a.amount !== "number" || !Number.isInteger(a.amount) || a.amount <= 0) throw invalid();
      sum += a.amount;
    }
    if (sum !== p.amount) throw invalid();
  }
  // حارس الاتساق: لا فاتورة تتجاوز تخصيصاتها مبلغها.
  const perInvoice = new Map<string, number>();
  for (const p of value.payments as DebtPayment[]) {
    for (const a of p.allocations) perInvoice.set(a.invoiceId, (perInvoice.get(a.invoiceId) ?? 0) + a.amount);
  }
  for (const [id, total] of perInvoice) {
    if (total > invoiceIds.get(id)!.amount) throw invalid();
  }
  return value as unknown as DebtsDoc;
}

/** محتوى ملف التصدير + اسمه: `abu-jrin-debts-YYYY-MM-DD.json`. */
export function exportDebtsJson(doc: DebtsDoc, now: Date = new Date()): { filename: string; json: string } {
  return {
    filename: `abu-jrin-debts-${localDateString(now)}.json`,
    json: JSON.stringify(doc, null, 2),
  };
}

/** يقرأ نص ملف نسخة احتياطية ويعيد وثيقته بعد التحقق الكامل — أو يرفضه كله. */
export function parseDebtsBackup(text: string): DebtsDoc {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalid();
  }
  return validateDebtsDoc(parsed);
}

/** تسمية العرض لمبلغ فاتورة أُدخل بالقديمة: القيمة القديمة بين قوسين. */
export function formatOldLiraNote(enteredOld: number): string {
  return `(${enteredOld.toLocaleString("ar-SY")} قديمة)`;
}

/** وصف مبلغ فاتورة للعرض: الجديدة بـ formatSyp + القديمة بين قوسين إن وُجدت. */
export function formatInvoiceAmount(invoice: DebtInvoice): string {
  const base = formatSyp(invoice.amount);
  return invoice.enteredOld != null ? `${base} ${formatOldLiraNote(invoice.enteredOld)}` : base;
}
