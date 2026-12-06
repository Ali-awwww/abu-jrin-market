import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useMyShop } from "@/lib/shop-owner";
import { loadDebts, persistDebts } from "@/lib/local";
import { debtReminderLink, formatSyp, type Shop } from "@/lib/market";
import { fieldCls } from "@/lib/ui";
import { RegisterShop } from "@/routes/my-shop";
import {
  INVALID_BACKUP_MESSAGE,
  addCustomer,
  addInvoice,
  addPayment,
  customerOldestUnpaidDate,
  customerOutstanding,
  customerOverdueBand,
  daysAgoLabel,
  daysOverdue,
  deleteCustomer,
  deleteInvoice,
  exportDebtsJson,
  filterCustomers,
  formatInvoiceAmount,
  invoiceRemaining,
  localDateString,
  overdueBandLabel,
  parseDebtsBackup,
  shopTotals,
  sortCustomers,
  toNewLira,
  type DebtCustomer,
  type DebtsDoc,
} from "@/lib/debts";

export const Route = createFileRoute("/debts")({
  head: () => ({
    meta: [
      { title: "دفتر الديون — سوق قرية أبو جرين" },
      { name: "description", content: "دفتر ديون دكانك: زبائنك وديونهم ودفعاتهم وتذكير واتساب — كله على جهازك." },
      { property: "og:title", content: "دفتر الديون في سوق أبو جرين" },
      { property: "og:description", content: "دفتر ديون دكانك على جهازك فقط." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DebtsPage,
});

/**
 * يصدّر وثيقة الديون: مشاركة الملف أولاً (مسار الهاتف)، وعند غيابها
 * أو فشلها تنزيل المتصفح الكلاسيكي (Blob + a[download]). بلا ملحق
 * Capacitor في v1.5.14 — إن فشل المساران على الهاتف فالحل المؤجل
 * @capacitor/share + @capacitor/filesystem في v1.5.15.
 */
export async function exportDebtsBackup(doc: DebtsDoc): Promise<"shared" | "downloaded"> {
  const { filename, json } = exportDebtsJson(doc);
  const file = new File([json], filename, { type: "application/json" });
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return "shared";
    } catch {
      // فشل المشاركة (أو ألغاها المستخدم): انتقل إلى التنزيل.
    }
  }
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return "downloaded";
}

/** صفحة دفتر الديون — الحارس نفسه في «دكاني»: لا بيان دين قبل ثبوت الملكية. */
export function DebtsPage() {
  const { user, loading, shop } = useMyShop();
  if (loading || (user && shop.isLoading)) return <p className="p-6 text-center text-xl">جارِ التحميل...</p>;
  if (!user)
    return (
      <main className="space-y-4 px-4 pt-10 text-center">
        <p className="text-5xl">🏪</p>
        <h1 className="text-2xl font-extrabold">هل عندك دكان في القرية؟</h1>
        <p className="text-lg text-muted-foreground">سجّل برقم هاتفك ثم أضف دكانك ومنتجاتك.</p>
        <Button asChild size="xl" className="w-full"><Link to="/account">الدخول / التسجيل</Link></Button>
      </main>
    );
  if (!shop.data) return <RegisterShop userId={user.id} />;
  if (shop.data.status === "pending")
    return (
      <main className="space-y-3 px-4 pt-10 text-center">
        <p className="text-5xl">⏳</p>
        <h1 className="text-2xl font-extrabold">{shop.data.name}</h1>
        <p className="text-xl">دكانك بانتظار موافقة المشرف. بعد الموافقة يظهر للناس وتقدر تضيف منتجاتك.</p>
      </main>
    );
  if (shop.data.status === "rejected")
    return (
      <main className="space-y-3 px-4 pt-10 text-center">
        <p className="text-5xl">❌</p><h1 className="text-2xl font-extrabold">{shop.data.name}</h1>
        <p className="text-xl">تم رفض طلب تسجيل دكانك.</p>
        <p className="text-muted-foreground">يمكنك تقديم طلب جديد بعد مراجعة بيانات دكانك.</p>
        <Button asChild size="xl" className="mt-2 w-full"><Link to="/my-shop">الذهاب إلى دكاني</Link></Button>
      </main>
    );
  return <DebtsLedger shop={shop.data} />;
}

function DebtsLedger({ shop }: { shop: Shop }) {
  const [doc, setDoc] = useState<DebtsDoc>(() => loadDebts());
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pendingRestore, setPendingRestore] = useState<DebtsDoc | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const totals = shopTotals(doc);
  const shown = filterCustomers(sortCustomers(doc), query);
  const selected = selectedId ? doc.customers.find((c) => c.id === selectedId) ?? null : null;

  function apply(next: DebtsDoc, okMsg: string) {
    persistDebts(next);
    setDoc(next);
    toast.success(okMsg);
  }

  function handleAddCustomer(e: React.FormEvent) {
    e.preventDefault();
    try {
      const { doc: next } = addCustomer(doc, name, phone);
      apply(next, "تمت إضافة الزبون");
      setName("");
      setPhone("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر إضافة الزبون");
    }
  }

  function handleDeleteCustomer(customer: DebtCustomer) {
    try {
      apply(deleteCustomer(doc, customer.id), "تم حذف الزبون");
      if (selectedId === customer.id) setSelectedId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حذف الزبون");
    }
  }

  async function handleExport() {
    try {
      await exportDebtsBackup(doc);
      toast.success("تم تصدير النسخة الاحتياطية");
    } catch {
      toast.error("تعذّر تصدير النسخة الاحتياطية");
    }
  }

  /** يقرأ ملفاً نصاً عبر FileReader — يعمل في WebView وفي jsdom (حيث لا توجد Blob.text). */
  function readFileText(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => reject(new Error("تعذّر قراءة الملف"));
      reader.readAsText(file);
    });
  }

  async function handleRestoreFile(file: File | null) {
    if (!file) return;
    try {
      const text = await readFileText(file);
      setPendingRestore(parseDebtsBackup(text));
    } catch {
      toast.error(INVALID_BACKUP_MESSAGE);
    }
  }

  function confirmRestore() {
    if (!pendingRestore) return;
    apply(pendingRestore, "تمت استعادة النسخة الاحتياطية");
    setPendingRestore(null);
    setSelectedId(null);
  }

  return (
    <main className="space-y-4 px-4 pt-6">
      <h1 className="text-2xl font-extrabold">📒 دفتر الديون</h1>
      <p className="text-lg text-muted-foreground">{shop.name} — زبائنك وديونهم ودفعاتهم.</p>

      <section className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
        <h2 className="text-xl font-bold">ملخص الدفتر</h2>
        {totals.totalOutstanding > 0 ? (
          <>
            <p className="text-lg">
              إجمالي المبالغ المستحقة على الزبائن:{" "}
              <span className="whitespace-nowrap font-bold">{formatSyp(totals.totalOutstanding)}</span>
            </p>
            <p className="text-base text-muted-foreground">
              زبائن مدينون: {totals.debtorCount} · متأخرون 30 يوماً فأكثر: {totals.overdue30Count}
            </p>
          </>
        ) : (
          <p className="text-base text-muted-foreground">لا مبالغ مستحقة — دفترك صافٍ.</p>
        )}
      </section>

      <form onSubmit={handleAddCustomer} className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
        <h2 className="text-xl font-bold">إضافة زبون</h2>
        <input className={fieldCls} placeholder="اسم الزبون" value={name} onChange={(e) => setName(e.target.value)} required />
        <input className={fieldCls} placeholder="رقم الهاتف / واتساب" inputMode="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        <Button size="xl" className="w-full">إضافة زبون</Button>
      </form>

      <input
        className={fieldCls}
        placeholder="ابحث بالاسم أو رقم الهاتف"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      {doc.customers.length === 0 ? (
        <p className="text-center text-lg text-muted-foreground">لا يوجد زبائن بعد — أضف أول زبون بالاسم ورقم الهاتف.</p>
      ) : shown.length === 0 ? (
        <p className="text-center text-lg text-muted-foreground">لا زبائن يطابقون البحث.</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((c) => {
            const out = customerOutstanding(doc, c.id);
            const oldest = customerOldestUnpaidDate(doc, c.id);
            const band = customerOverdueBand(doc, c.id);
            const hasInvoices = doc.invoices.some((i) => i.customerId === c.id);
            const open = selectedId === c.id;
            return (
              <li key={c.id} className="space-y-2 rounded-2xl border border-border bg-card p-3 shadow-soft">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-lg font-bold">{c.name}</p>
                    <p className="text-base text-muted-foreground" dir="ltr">{c.phone}</p>
                  </div>
                  <span className="whitespace-nowrap text-lg font-bold">{formatSyp(out)}</span>
                </div>
                {out > 0 && oldest && (
                  band > 0 ? (
                    <p className="text-base font-bold text-destructive">{overdueBandLabel(band)}</p>
                  ) : (
                    <p className="text-sm text-muted-foreground">{daysAgoLabel(daysOverdue(oldest))}</p>
                  )
                )}
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setSelectedId(open ? null : c.id)}>
                    {open ? "إخفاء التفاصيل" : "عرض التفاصيل"}
                  </Button>
                  {out > 0 && (
                    <Button asChild variant="whatsapp" size="sm">
                      <a href={debtReminderLink(c.phone, c.name, out, shop.name)} target="_blank" rel="noopener">تذكير واتساب</a>
                    </Button>
                  )}
                  {!hasInvoices && (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="outline" size="sm">حذف الزبون</Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>هل أنت متأكد من حذف هذا الزبون؟</AlertDialogTitle>
                          <AlertDialogDescription>سيُحذف «{c.name}» نهائياً من دفتر الديون ولا يمكن التراجع عن ذلك.</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>تراجع</AlertDialogCancel>
                          <AlertDialogAction onClick={() => handleDeleteCustomer(c)}>حذف</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </div>
                {open && selected && (
                  <CustomerDetail
                    key={selected.id}
                    doc={doc}
                    customer={selected}
                    onApply={apply}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}

      <section className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
        <h2 className="text-xl font-bold">💾 النسخة الاحتياطية</h2>
        <p className="text-base text-muted-foreground">
          البيانات على جهازك فقط — إن مسحت بيانات التطبيق دون تصدير تضيع الديون نهائياً. صدّر نسخة احتياطية واحتفظ بها في مكان آمن.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={handleExport}>تصدير نسخة احتياطية</Button>
          <Button variant="outline" onClick={() => fileRef.current?.click()}>استعادة نسخة احتياطية</Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              e.target.value = "";
              void handleRestoreFile(f);
            }}
          />
        </div>
      </section>

      <AlertDialog open={pendingRestore != null} onOpenChange={(open) => { if (!open) setPendingRestore(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>استعادة نسخة احتياطية؟</AlertDialogTitle>
            <AlertDialogDescription>ستستبدل الاستعادة كل بيانات الدفتر الحالية</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>تراجع</AlertDialogCancel>
            <AlertDialogAction onClick={confirmRestore}>استعادة</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}

/** تفصيل زبون: فواتيره ودفعاته ونموذجا إضافة دين وتسجيل دفعة. */
function CustomerDetail({ doc, customer, onApply }: {
  doc: DebtsDoc;
  customer: DebtCustomer;
  onApply: (next: DebtsDoc, okMsg: string) => void;
}) {
  const [invAmount, setInvAmount] = useState("");
  const [invCurrency, setInvCurrency] = useState<"new" | "old">("new");
  const [invDate, setInvDate] = useState(() => localDateString(new Date()));
  const [invNote, setInvNote] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(() => localDateString(new Date()));

  const invoices = doc.invoices
    .filter((i) => i.customerId === customer.id)
    .sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1));
  const payments = doc.payments
    .filter((p) => p.customerId === customer.id)
    .sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1));
  const outstanding = customerOutstanding(doc, customer.id);

  const oldPreview = invCurrency === "old" ? Number(invAmount) : NaN;
  const showPreview =
    invCurrency === "old" &&
    invAmount.trim() !== "" &&
    Number.isFinite(oldPreview) &&
    Number.isInteger(oldPreview) &&
    oldPreview > 0;

  function submitInvoice(e: React.FormEvent) {
    e.preventDefault();
    try {
      const raw = Number(invAmount);
      if (invAmount.trim() === "" || Number.isNaN(raw)) throw new RangeError("أدخل المبلغ رقماً صحيحاً");
      let amountNew: number;
      let enteredOld: number | undefined;
      if (invCurrency === "old") {
        enteredOld = raw;
        amountNew = toNewLira(raw);
      } else {
        amountNew = raw;
      }
      const { doc: next } = addInvoice(doc, customer.id, amountNew, invDate, {
        ...(invNote.trim() ? { note: invNote } : {}),
        ...(enteredOld != null ? { enteredOld } : {}),
      });
      onApply(next, "تمت إضافة الدين");
      setInvAmount("");
      setInvNote("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر إضافة الدين");
    }
  }

  function submitPayment(e: React.FormEvent) {
    e.preventDefault();
    try {
      const raw = Number(payAmount);
      if (payAmount.trim() === "" || Number.isNaN(raw)) throw new RangeError("أدخل المبلغ رقماً صحيحاً");
      const { doc: next } = addPayment(doc, customer.id, raw, payDate);
      onApply(next, "تم تسجيل الدفعة");
      setPayAmount("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر تسجيل الدفعة");
    }
  }

  function handleDeleteInvoice(invoiceId: string) {
    try {
      onApply(deleteInvoice(doc, invoiceId), "تم حذف الدين");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حذف الدين");
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      {invoices.length === 0 ? (
        <p className="text-base text-muted-foreground">لا ديون مسجلة لهذا الزبون.</p>
      ) : (
        <ul className="space-y-2">
          {invoices.map((inv) => {
            const remaining = invoiceRemaining(doc, inv.id);
            return (
              <li key={inv.id} className="space-y-1 rounded-xl border border-border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-base">
                      <span className="whitespace-nowrap" dir="ltr">{inv.date}</span>
                      {" — "}
                      <span className="whitespace-nowrap font-bold">{formatInvoiceAmount(inv)}</span>
                    </p>
                    {inv.note ? <p className="text-sm text-muted-foreground">{inv.note}</p> : null}
                    {remaining === 0 ? (
                      <p className="text-sm font-bold">مسددة ✓</p>
                    ) : remaining < inv.amount ? (
                      <p className="text-sm text-muted-foreground">
                        المتبقي: <span className="whitespace-nowrap font-bold">{formatSyp(remaining)}</span>
                      </p>
                    ) : null}
                  </div>
                  {remaining === inv.amount && (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="outline" size="sm">حذف الدين</Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>هل أنت متأكد من حذف هذا الدين؟</AlertDialogTitle>
                          <AlertDialogDescription>
                            سيُحذف دين {formatSyp(inv.amount)} بتاريخ {inv.date} نهائياً ولا يمكن التراجع عن ذلك.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>تراجع</AlertDialogCancel>
                          <AlertDialogAction onClick={() => handleDeleteInvoice(inv.id)}>حذف</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {payments.length > 0 && (
        <>
          <h3 className="text-lg font-bold">الدفعات</h3>
          <ul className="space-y-1">
            {payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 text-base">
                <span className="whitespace-nowrap" dir="ltr">{p.date}</span>
                <span>
                  دفعة <span className="whitespace-nowrap font-bold">{formatSyp(p.amount)}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <form onSubmit={submitInvoice} className="space-y-2">
        <h3 className="text-lg font-bold">إضافة دين</h3>
        <div className="grid grid-cols-2 gap-2">
          <input className={fieldCls} placeholder="المبلغ بالليرة" inputMode="decimal" value={invAmount} onChange={(e) => setInvAmount(e.target.value)} required />
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant={invCurrency === "new" ? "default" : "outline"} onClick={() => setInvCurrency("new")}>جديدة</Button>
            <Button type="button" variant={invCurrency === "old" ? "default" : "outline"} onClick={() => setInvCurrency("old")}>قديمة</Button>
          </div>
        </div>
        {showPreview && (
          <p className="text-base text-muted-foreground">= {formatSyp(toNewLira(oldPreview))} جديدة</p>
        )}
        <label className="block text-lg font-bold">تاريخ الدين
          <input type="date" className={fieldCls} aria-label="تاريخ الدين" value={invDate} onChange={(e) => setInvDate(e.target.value)} required />
        </label>
        <input className={fieldCls} placeholder="ملاحظة (اختياري)" maxLength={140} value={invNote} onChange={(e) => setInvNote(e.target.value)} />
        <Button size="xl" className="w-full">إضافة دين</Button>
      </form>

      {outstanding > 0 && (
        <form onSubmit={submitPayment} className="space-y-2">
          <h3 className="text-lg font-bold">تسجيل دفعة</h3>
          <p className="text-base text-muted-foreground">
            المتبقي على الزبون: <span className="whitespace-nowrap font-bold">{formatSyp(outstanding)}</span>
          </p>
          <input className={fieldCls} placeholder="مبلغ الدفعة" inputMode="decimal" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} required />
          <label className="block text-lg font-bold">تاريخ الدفعة
            <input type="date" className={fieldCls} aria-label="تاريخ الدفعة" value={payDate} onChange={(e) => setPayDate(e.target.value)} required />
          </label>
          <Button size="xl" className="w-full">تسجيل دفعة</Button>
        </form>
      )}
    </div>
  );
}
