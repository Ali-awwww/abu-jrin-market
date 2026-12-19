// دفتر الديون (v1.5.15) — منطق نقي فقط: بلا React وبلا Supabase وبلا
// localStorage مباشرةً. كل البيانات على هذا الجهاز فقط ولا تُرسل إلى
// أي خادم أبداً (انظر local.ts). المبالغ بالليرة الجديدة، أعداد صحيحة
// أكبر من صفر، بلا كسور أبداً.

import { formatSyp, intlPhone, normalizeArabicSearch, parseStrictDateYYYYMMDD } from "./market";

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
  archivedAt?: number; // v1.5.15: لحظة الأرشفة — زبون مسدَّد مخفي من القائمة النشطة فقط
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

/** رسالة رفض دفعة مؤرخة قبل الدين الذي تسدّده (عيب كونان — v1.5.20). */
export const PAYMENT_BEFORE_DEBT_MESSAGE =
  "تاريخ الدفعة قبل تاريخ الدين — لا يمكن تسجيل دفعة قبل وجود الدين؛ صحّح التاريخ";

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

/** رسالة الرفض الموحدة لمبلغ قديم أقل من 50 ليرة (إصلاح م1 — v1.5.15). */
export const OLD_LT_50_MESSAGE = "المبلغ القديم أقل من 50 ليرة — لا يساوي ليرة جديدة واحدة";

/**
 * يحوّل مبلغاً قديماً إلى الجديدة مع رفض 1–49 برسالة واضحة (م1):
 * 49 قديمة = 0 جديدة بالتقريب، فلا معنى لحفظها ولا لعرض «= ٠ جديدة».
 */
export function convertOldAmount(oldAmount: number): number {
  if (!Number.isFinite(oldAmount) || oldAmount <= 0)
    throw new RangeError("أدخل مبلغاً أكبر من صفر");
  if (oldAmount < 50) throw new RangeError(OLD_LT_50_MESSAGE);
  return toNewLira(oldAmount);
}

/* ---------- تطبيع الإدخال (إصلاح م3 — v1.5.15) ---------- */

/** يحوّل الأرقام المشرقية ٠–٩ والفارسية ۰–۹ إلى أرقام غربية 0–9. */
export function normalizeDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
}

/**
 * يطبّع مدخلاً رقمياً: أرقام مشرقية ← غربية، وتجريد الفواصل
 * (`,` و`٬`) والمسافات. النقطة العشرية تُترك ليُرفض الكسر لاحقاً
 * بوصفه مبلغاً غير صحيح.
 */
export function normalizeNumericInput(input: string): string {
  return normalizeDigits(input).replace(/[\s,٬]/g, "");
}

/** يقرأ مبلغاً مدخلاً نصاً بعد التطبيع؛ NaN إن لم يكن رقماً. */
export function parseAmountInput(input: string): number {
  const clean = normalizeNumericInput(input);
  if (clean === "") return NaN;
  return Number(clean);
}

/**
 * العرض بالليرة القديمة أولاً (v1.5.15): مبلغ جديد مخزَّن N يُعرض
 * «N×100 ل.س قديمة»، والمكافئ بالجديدة يأتي بعده بـ formatSyp.
 */
export function formatOldPrimary(amountNew: number): string {
  return `${(amountNew * 100).toLocaleString("ar-SY")} ل.س قديمة`;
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
  // م3: الهاتف المشرقي (٠٩٤٤…) يُطبَّع غربياً قبل intlPhone — وإلا
  // أسقطه ‎\D‎ فصار رقماً فارغاً.
  const intl = intlPhone(normalizeNumericInput(phone));
  if (!/^963[1-9]\d{8,9}$/.test(intl)) throw new RangeError("أدخل رقم هاتف سوري صحيح");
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
 * المستحق المؤهل بتاريخ دفعة (v1.5.20): مجموع متبقي الفواتير غير
 * المسددة التي تاريخها ≤ تاريخ الدفعة. دفعة لا تسدّد ديناً لم يوجد
 * بعد بتاريخها — وإلا ظهر رصيد سالب في السجل (عيب كونان).
 */
export function customerEligibleOutstanding(doc: DebtsDoc, customerId: string, date: string): number {
  return unpaidInvoices(doc, customerId)
    .filter((i) => i.date <= date)
    .reduce((sum, i) => sum + invoiceRemaining(doc, i.id), 0);
}

/**
 * يسجّل دفعة لزبون ويخصّصها من أقدم فاتورة غير مسددة (FIFO): تستهلك
 * الدفعة من الأقدم فالأقدم، وتُسجَّل كل حصة في allocations. الدفعة
 * الأكبر من المستحق مرفوضة — لا رصيد دائن في v1. ومنذ v1.5.20
 * التخصيص للفواتير المؤهلة بتاريخ الدفعة فقط (تاريخها ≤ تاريخ
 * الدفعة)، وما تجاوز المؤهل مرفوض برسالة واضحة.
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
  if (amount > customerEligibleOutstanding(doc, customerId, date))
    throw new RangeError(PAYMENT_BEFORE_DEBT_MESSAGE);
  let left = amount;
  const allocations: { invoiceId: string; amount: number }[] = [];
  for (const inv of unpaidInvoices(doc, customerId).filter((i) => i.date <= date)) {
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

/**
 * دفعة واعية بمجموعة هواتف (جولة إصلاح v1.5.15): توزّع المبلغ على
 * فواتير أعضاء المجموعة بالأقدم أولاً — الأعضاء مرتبون بتاريخ أقدم
 * فاتورة غير مسددة لكل منهم، وداخل كل عضو يعيد addPayment توزيع
 * FIFO المعتاد. تُسجَّل دفعة منفصلة لكل عضو يأخذ حصة: تخصيصات
 * الدفعة الواحدة لا تعبر الأعضاء (التحقق يربط التخصيص بصاحب الدفعة).
 * المبلغ الأكبر من مستحق المجموعة كله مرفوض برسالة addPayment نفسها.
 */
export function addPaymentToGroup(
  doc: DebtsDoc,
  customerIds: string[],
  amount: number,
  date: string,
  now: number = Date.now(),
): { doc: DebtsDoc; payments: DebtPayment[] } {
  const ids = [...new Set(customerIds)];
  for (const id of ids) {
    if (!doc.customers.some((c) => c.id === id)) throw new RangeError("الزبون غير موجود");
  }
  validateDebtAmount(amount);
  validateDebtDate(date, now);
  const totalOutstanding = ids.reduce((s, id) => s + customerOutstanding(doc, id), 0);
  if (amount > totalOutstanding) throw new RangeError("المبلغ أكبر من المتبقي على الزبون");
  // v1.5.20: السقف هو مجموع المؤهل بتاريخ الدفعة عبر الأعضاء، وحصة
  // كل عضو محدودة بمؤهله هو — فلا تُخصَّص دفعة لفاتورة لاحقة لتاريخها
  // ولا يُرفض توزيع صالح عبر الأعضاء.
  const totalEligible = ids.reduce((s, id) => s + customerEligibleOutstanding(doc, id, date), 0);
  if (amount > totalEligible) throw new RangeError(PAYMENT_BEFORE_DEBT_MESSAGE);
  // الأعضاء بتاريخ أقدم دين غير مسدد لكل منهم (بلا دين آخراً).
  const ordered = [...ids].sort((x, y) => {
    const dx = customerOldestUnpaidDate(doc, x);
    const dy = customerOldestUnpaidDate(doc, y);
    if (dx === dy) return 0;
    if (dx == null) return 1;
    if (dy == null) return -1;
    return dx < dy ? -1 : 1;
  });
  let left = amount;
  let next = doc;
  const payments: DebtPayment[] = [];
  for (const id of ordered) {
    if (left <= 0) break;
    const take = Math.min(left, customerEligibleOutstanding(next, id, date));
    if (take <= 0) continue;
    const r = addPayment(next, id, take, date, now);
    next = r.doc;
    payments.push(r.payment);
    left -= take;
  }
  return { doc: next, payments };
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

/**
 * حذف دفعة (v1.5.15): يحذف الدفعة وتخصيصاتها معها؛ المتبقي على
 * الفواتير والمستحق على الزبون يعودان تلقائياً لأنهما مشتقان من
 * الدفعات الباقية. أي دفعة قابلة للحذف. معرّف غير موجود → RangeError.
 */
export function deletePayment(doc: DebtsDoc, paymentId: string): DebtsDoc {
  if (!doc.payments.some((p) => p.id === paymentId)) throw new RangeError("الدفعة غير موجودة");
  return { ...doc, payments: doc.payments.filter((p) => p.id !== paymentId) };
}

/**
 * أرشفة زبون (v1.5.15): تضع archivedAt — فقط حين المستحق = 0 وله
 * فاتورة واحدة على الأقل (مسدَّد بالكامل). الأرشفة عرض فقط: البيانات
 * والتوتالات بلا تغيير. غير ذلك → RangeError برسالة واضحة.
 */
export function archiveCustomer(doc: DebtsDoc, customerId: string, now: number = Date.now()): DebtsDoc {
  const customer = doc.customers.find((c) => c.id === customerId);
  if (!customer) throw new RangeError("الزبون غير موجود");
  if (customerOutstanding(doc, customerId) !== 0)
    throw new RangeError("لا يمكن أرشفة زبون عليه دين — الأرشفة للمسدَّدين بالكامل فقط");
  if (!doc.invoices.some((i) => i.customerId === customerId))
    throw new RangeError("لا يمكن أرشفة زبون بلا فواتير");
  return {
    ...doc,
    customers: doc.customers.map((c) => (c.id === customerId ? { ...c, archivedAt: now } : c)),
  };
}

/** استعادة زبون مؤرشف: تزيل archivedAt. مسموحة دائماً. */
export function unarchiveCustomer(doc: DebtsDoc, customerId: string): DebtsDoc {
  const customer = doc.customers.find((c) => c.id === customerId);
  if (!customer) throw new RangeError("الزبون غير موجود");
  return {
    ...doc,
    customers: doc.customers.map((c) => {
      if (c.id !== customerId) return c;
      const { archivedAt: _archivedAt, ...rest } = c;
      return rest;
    }),
  };
}

/**
 * قاعدة العرض (v1.5.15): القائمة الرئيسية تعرض زبوناً إن كان مستحقه
 * > 0 أو غير مؤرشف؛ الأرشيف يعرض المؤرشفين ذوي المستحق 0 فقط.
 * مؤرشف بمستحق > 0 (دين جديد بعد الأرشفة) يعود نشطاً تلقائياً.
 */
export function partitionCustomers(doc: DebtsDoc): { active: DebtCustomer[]; archived: DebtCustomer[] } {
  const active: DebtCustomer[] = [];
  const archived: DebtCustomer[] = [];
  for (const c of doc.customers) {
    if (c.archivedAt != null && customerOutstanding(doc, c.id) === 0) archived.push(c);
    else active.push(c);
  }
  return { active, archived };
}

/* ---------- التوتالات والترتيب والبحث ---------- */

/** تاريخ أقدم فاتورة غير مسددة لزبون، أو null إن لم يكن عليه دين. */
export function customerOldestUnpaidDate(doc: DebtsDoc, customerId: string): string | null {
  const unpaid = unpaidInvoices(doc, customerId);
  return unpaid.length ? unpaid[0]!.date : null;
}

/** تاريخ أقدم فاتورة غير مسددة بين أعضاء مجموعة هواتف، أو null بلا دين. */
export function groupOldestUnpaidDate(doc: DebtsDoc, customerIds: string[]): string | null {
  let oldest: string | null = null;
  for (const id of customerIds) {
    const d = customerOldestUnpaidDate(doc, id);
    if (d != null && (oldest == null || d < oldest)) oldest = d;
  }
  return oldest;
}

/** نطاق الزبون = نطاق أقدم فاتورة غير مسددة له. */
export function customerOverdueBand(doc: DebtsDoc, customerId: string, now: number = Date.now()): OverdueBand {
  const oldest = customerOldestUnpaidDate(doc, customerId);
  if (!oldest) return 0;
  return overdueBand(daysOverdue(oldest, now));
}

/** نطاق مجموعة هواتف = نطاق أقدم فاتورة غير مسددة بين أعضائها كلهم. */
export function groupOverdueBand(doc: DebtsDoc, customerIds: string[], now: number = Date.now()): OverdueBand {
  let oldest: string | null = null;
  for (const id of customerIds) {
    const d = customerOldestUnpaidDate(doc, id);
    if (d != null && (oldest == null || d < oldest)) oldest = d;
  }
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

/** مجموع ما دفعه زبون (بالليرة الجديدة). */
export function customerPaidTotal(doc: DebtsDoc, customerId: string): number {
  return doc.payments
    .filter((p) => p.customerId === customerId)
    .reduce((s, p) => s + p.amount, 0);
}

/** حالة الزبون الثلاث: عليه دين (بلا دفع) / سدّد جزءاً / مسدِّد بالكامل. */
export type CustomerStatus = "owed" | "partial" | "settled";

export function customerStatus(doc: DebtsDoc, customerId: string): CustomerStatus {
  const out = customerOutstanding(doc, customerId);
  if (out === 0) return "settled";
  return customerPaidTotal(doc, customerId) > 0 ? "partial" : "owed";
}

/** آخر حركة للزبون = أحدث تاريخ فاتورة أو دفعة، أو null بلا حركات. */
export function customerLastActivity(doc: DebtsDoc, customerId: string): string | null {
  let latest: string | null = null;
  for (const i of doc.invoices) {
    if (i.customerId === customerId && (latest == null || i.date > latest)) latest = i.date;
  }
  for (const p of doc.payments) {
    if (p.customerId === customerId && (latest == null || p.date > latest)) latest = p.date;
  }
  return latest;
}

/**
 * مجموع الدفعات في آخر 7 أيام تقويمية (اليوم + 6 أيام قبله)، شاملاً
 * دفعات المؤرشفين — الأرشفة عرض فقط فلا تستثني شيئاً. بداية النافذة
 * بأيام تقويمية (منتصف ليل محلي ناقص 6 أيام) لا بطرح مللي ثانية من
 * now — فلا يزيحها تغيّر التوقيت الصيفي عند الحدود (جولة الإصلاح 1).
 */
export function weekPaymentsTotal(doc: DebtsDoc, now: number = Date.now()): number {
  const today = localDateString(new Date(now));
  const d = new Date(now);
  const start = localDateString(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 6));
  return doc.payments
    .filter((p) => p.date >= start && p.date <= today)
    .reduce((s, p) => s + p.amount, 0);
}

/* ---------- التجميع حسب الهاتف والترتيب (v1.5.15) ---------- */

/** بطاقة زبون واحدة لكل رقم هاتف (تجميع عرضي): المجاميع مدمجة. */
export type PhoneGroup = {
  phone: string;
  representative: DebtCustomer; // الأقدم إنشاءً — اسمه اسم البطاقة
  members: DebtCustomer[];
  invoiced: number;
  paid: number;
  outstanding: number;
  lastActivity: string | null;
  status: CustomerStatus;
};

export function groupCustomersByPhone(doc: DebtsDoc): PhoneGroup[] {
  const byPhone = new Map<string, DebtCustomer[]>();
  for (const c of doc.customers) {
    const list = byPhone.get(c.phone) ?? [];
    list.push(c);
    byPhone.set(c.phone, list);
  }
  const groups: PhoneGroup[] = [];
  for (const [phone, members] of byPhone) {
    const sorted = [...members].sort((x, y) =>
      x.createdAt === y.createdAt ? (x.id < y.id ? -1 : 1) : x.createdAt - y.createdAt,
    );
    const invoiced = sorted.reduce(
      (s, c) => s + doc.invoices.filter((i) => i.customerId === c.id).reduce((a, i) => a + i.amount, 0),
      0,
    );
    const paid = sorted.reduce((s, c) => s + customerPaidTotal(doc, c.id), 0);
    const outstanding = invoiced - paid;
    let lastActivity: string | null = null;
    for (const c of sorted) {
      const la = customerLastActivity(doc, c.id);
      if (la != null && (lastActivity == null || la > lastActivity)) lastActivity = la;
    }
    const status: CustomerStatus =
      outstanding === 0 ? "settled" : paid > 0 ? "partial" : "owed";
    groups.push({ phone, representative: sorted[0]!, members: sorted, invoiced, paid, outstanding, lastActivity, status });
  }
  return groups;
}

/** أوضاع ترتيب القائمة الثلاثة. */
export type CustomerSortMode = "highest" | "recent" | "alpha";

export function sortGroups(groups: PhoneGroup[], mode: CustomerSortMode): PhoneGroup[] {
  const sorted = [...groups];
  const byActivity = (a: PhoneGroup, b: PhoneGroup): number => {
    if (a.lastActivity === b.lastActivity) return 0;
    if (a.lastActivity == null) return 1;
    if (b.lastActivity == null) return -1;
    return a.lastActivity < b.lastActivity ? 1 : -1;
  };
  const byName = (a: PhoneGroup, b: PhoneGroup): number =>
    a.representative.name.localeCompare(b.representative.name, "ar");
  if (mode === "highest") {
    sorted.sort((a, b) => b.outstanding - a.outstanding || byActivity(a, b) || byName(a, b));
  } else if (mode === "recent") {
    sorted.sort((a, b) => byActivity(a, b) || b.outstanding - a.outstanding || byName(a, b));
  } else {
    sorted.sort(byName);
  }
  return sorted;
}

/* ---------- السجل الموحد وكشف الحساب (v1.5.15) ---------- */

/** صف في السجل الموحد (الأحدث أولاً) مع الرصيد بعده. */
export type TimelineEntry = {
  kind: "invoice" | "payment";
  id: string;
  amount: number;
  date: string;
  note?: string;
  createdAt: number;
  balanceAfter: number;
};

/**
 * السجل الموحد لديون ودفعات زبون (أو مجموعة هواتف): الأحدث أولاً،
 * و«الرصيد بعدها» يُحسب بترتيب العرض نفسه — يبدأ من المتبقي الحالي
 * ويتراجع: الدفعة ترفع الرصيد السابق بمبلغها، والدين يخفضه.
 */
export function buildTimeline(doc: DebtsDoc, customerIds: string[]): TimelineEntry[] {
  const ids = new Set(customerIds);
  const raw: Omit<TimelineEntry, "balanceAfter">[] = [
    ...doc.invoices
      .filter((i) => ids.has(i.customerId))
      .map((i): Omit<TimelineEntry, "balanceAfter"> => ({
        kind: "invoice",
        id: i.id,
        amount: i.amount,
        date: i.date,
        ...(i.note != null ? { note: i.note } : {}),
        createdAt: i.createdAt,
      })),
    ...doc.payments
      .filter((p) => ids.has(p.customerId))
      .map((p): Omit<TimelineEntry, "balanceAfter"> => ({
        kind: "payment",
        id: p.id,
        amount: p.amount,
        date: p.date,
        createdAt: p.createdAt,
      })),
  ];
  raw.sort((a, b) =>
    a.date === b.date
      ? b.createdAt - a.createdAt
      : a.date < b.date
        ? 1
        : -1,
  );
  let running = customerIds.reduce((s, id) => s + customerOutstanding(doc, id), 0);
  return raw.map((e) => {
    const balanceAfter = running;
    running += e.kind === "payment" ? e.amount : -e.amount;
    return { ...e, balanceAfter };
  });
}

/**
 * نص كشف حساب نصي: اسم المحل، الزبون، التاريخ، الديون والدفعات
 * مفصّلة (الأقدم أولاً)، والمتبقي — قديمة أولاً كما في الشاشتين.
 */
export function buildStatement(
  doc: DebtsDoc,
  customerIds: string[],
  name: string,
  phone: string,
  shopName: string,
  today: string,
): string {
  const ids = new Set(customerIds);
  const invoices = doc.invoices
    .filter((i) => ids.has(i.customerId))
    .sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1));
  const payments = doc.payments
    .filter((p) => ids.has(p.customerId))
    .sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1));
  const outstanding = customerIds.reduce((s, id) => s + customerOutstanding(doc, id), 0);
  const lines: string[] = [
    `كشف حساب — ${shopName}`,
    `الزبون: ${name} — ${phone}`,
    `التاريخ: ${today}`,
    "",
    "الديون:",
    ...(invoices.length
      ? invoices.map(
          (i) => `- ${i.date}: ${formatOldPrimary(i.amount)}${i.note ? ` — ${i.note}` : ""}`,
        )
      : ["لا ديون مسجلة"]),
    "",
    "الدفعات:",
    ...(payments.length
      ? payments.map((p) => `- ${p.date}: ${formatOldPrimary(p.amount)}`)
      : ["لا دفعات مسجلة"]),
    "",
    `المتبقي: ${formatOldPrimary(outstanding)} (≈ ${formatSyp(outstanding)})`,
  ];
  return lines.join("\n");
}

/** بحث نصي محلي بالاسم أو رقم الهاتف (بأي صيغة: محلي أو دولي). */
export function filterCustomers(customers: DebtCustomer[], query: string): DebtCustomer[] {
  const q = query.trim();
  if (!q) return customers;
  // م3: الرقم المشرقي في البحث يُطبَّع قبل المطابقة.
  const digits = normalizeNumericInput(q).replace(/\D/g, "");
  // تطبيع عربي (كونان): «ابراهيم» يجد «إبراهيم» و«فاطمه» تجد «فاطمة».
  const nq = normalizeArabicSearch(q);
  return customers.filter(
    (c) =>
      normalizeArabicSearch(c.name).includes(nq) ||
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
  archivedAt?: unknown;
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
    // v1.5.15: archivedAt اختياري — نسخ قديمة بلا الحقل تُستعاد سليمة.
    if (c.archivedAt !== undefined && (typeof c.archivedAt !== "number" || !Number.isFinite(c.archivedAt)))
      throw invalid();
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
      // v1.5.20: تخصيص تاريخ دفعته قبل تاريخ فاتورته = وثيقة غير
      // صالحة — نسخة تحمل العيب تُرفض كلها ذرّياً كالمعتاد.
      if ((p.date as string) < inv.date) throw invalid();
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
