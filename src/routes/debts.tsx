import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useMyShop } from "@/lib/shop-owner";
import { loadDebts, persistDebts } from "@/lib/local";
import { debtReminderLink, formatSyp, intlPhone, type Shop } from "@/lib/market";
import { fieldCls, copyTextToClipboard } from "@/lib/ui";
import { RegisterShop, ShopLoadError } from "@/routes/my-shop";
import {
  INVALID_BACKUP_MESSAGE,
  OLD_LT_50_MESSAGE,
  addCustomer,
  addInvoice,
  addPaymentToGroup,
  archiveCustomer,
  buildStatement,
  buildTimeline,
  convertOldAmount,
  customerOutstanding,
  daysAgoLabel,
  daysOverdue,
  deleteCustomer,
  deleteInvoice,
  deletePayment,
  exportDebtsJson,
  filterCustomers,
  formatOldPrimary,
  groupOldestUnpaidDate,
  groupCustomersByPhone,
  groupOverdueBand,
  invoiceRemaining,
  localDateString,
  overdueBandLabel,
  parseAmountInput,
  parseDebtsBackup,
  partitionCustomers,
  sortGroups,
  toNewLira,
  unarchiveCustomer,
  validateCustomer,
  weekPaymentsTotal,
  type CustomerSortMode,
  type DebtsDoc,
  type PhoneGroup,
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
 * Capacitor — م5 ما زال مؤجلاً بعد v1.5.15: إن فشل المساران على
 * الهاتف فالحل المؤجل @capacitor/share + @capacitor/filesystem.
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

/** نص رسالة التذكير نفسها (من debtReminderLink) لعرضها كاملة قبل الإرسال. */
function reminderMessage(phone: string, name: string, outstanding: number, shopName: string): string {
  const link = debtReminderLink(phone, name, outstanding, shopName);
  return decodeURIComponent(link.split("text=")[1] ?? "");
}

const SORT_LABELS: Record<CustomerSortMode, string> = {
  highest: "الأعلى ديناً",
  recent: "الأحدث حركة",
  alpha: "أبجدي",
};

const SORT_ORDER: CustomerSortMode[] = ["highest", "recent", "alpha"];

type ListFilter = "all" | "owed" | "partial" | "settled";

const FILTER_LABELS: { key: ListFilter; label: string }[] = [
  { key: "all", label: "الكل" },
  { key: "owed", label: "عليه دين" },
  { key: "partial", label: "سدّد جزءاً" },
  { key: "settled", label: "مسدِّد بالكامل" },
];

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
  if (shop.isError && !shop.data) return <ShopLoadError onRetry={() => void shop.refetch()} />;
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
  return <DebtsLedger shop={shop.data} userId={user.id} />;
}

type SheetState =
  | { kind: "addCustomer" }
  | { kind: "addInvoice"; phone: string }
  | { kind: "addPayment"; phone: string }
  | { kind: "editCustomer"; phone: string }
  | { kind: "reminder"; phone: string }
  | { kind: "statement"; phone: string }
  | { kind: "backup" };

type ConfirmState =
  | { kind: "payment"; paymentId: string; group: PhoneGroup }
  | { kind: "invoice"; invoiceId: string }
  | { kind: "customer"; group: PhoneGroup };

function DebtsLedger({ shop, userId }: { shop: Shop; userId: string }) {
  const scope = { userId, shopId: shop.id };
  const [doc, setDoc] = useState<DebtsDoc>(() => loadDebts(scope));
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ListFilter>("all");
  const [sortMode, setSortMode] = useState<CustomerSortMode>("highest");
  const [selectedPhone, setSelectedPhone] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [pendingRestore, setPendingRestore] = useState<DebtsDoc | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const { active, archived } = partitionCustomers(doc);
  const groups = sortGroups(groupCustomersByPhone({ ...doc, customers: active }), sortMode);
  const shown = groups.filter((g) => {
    if (filter !== "all" && g.status !== filter) return false;
    if (!query.trim()) return true;
    return filterCustomers(g.members, query).length > 0;
  });
  const selectedGroup = selectedPhone
    ? groupCustomersByPhone({ ...doc, customers: active }).find((g) => g.phone === selectedPhone) ?? null
    : null;

  // توتالات الملخص: كل الزبائن (نشطين ومؤرشفين — المسدَّد يساهم بـ 0 أصلاً).
  const totalOutstanding = doc.customers.reduce((s, c) => s + customerOutstanding(doc, c.id), 0);
  const debtorCount = doc.customers.filter((c) => customerOutstanding(doc, c.id) > 0).length;
  const weekPaid = weekPaymentsTotal(doc);

  function apply(next: DebtsDoc, okMsg: string): boolean {
    // فشل الكتابة (تخزين ممتلئ) لا يكذب «تم»: تبقى الحالة السابقة
    // كما هي على الشاشة وفي التخزين، وخطأ صريح (كونان 2026-12-17).
    if (!persistDebts(next, scope)) {
      toast.error("تعذّر الحفظ — تخزين الجهاز ممتلئ أو محظور، لم يتغيّر شيء");
      return false;
    }
    setDoc(next);
    toast.success(okMsg);
    return true;
  }

  function cycleSort() {
    const i = SORT_ORDER.indexOf(sortMode);
    setSortMode(SORT_ORDER[(i + 1) % SORT_ORDER.length]!);
  }

  function handleArchive(group: PhoneGroup) {
    try {
      let next = doc;
      let archivedAny = false;
      for (const m of group.members) {
        // الأرشفة للمسدَّدين فقط؛ العضو المدين يبقى (لا يحصل مع مستحق 0 للمجموعة).
        if (customerOutstanding(next, m.id) !== 0) continue;
        try {
          // جولة الإصلاح 1: عضو بلا فواتير لا يمكن أرشفته — يُتخطَّى
          // بدل إفشال أرشفة المجموعة كلها.
          next = archiveCustomer(next, m.id);
          archivedAny = true;
        } catch {
          // لا فواتير لهذا العضو: يبقى كما هو وتستمر الأرشفة لغيره.
        }
      }
      if (!archivedAny) {
        toast.error("لا يمكن أرشفة هذا الزبون");
        return;
      }
      if (apply(next, "تمت أرشفة الزبون")) setSelectedPhone(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّرت الأرشفة");
    }
  }

  function handleUnarchive(customerId: string) {
    try {
      apply(unarchiveCustomer(doc, customerId), "تمت استعادة الزبون");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّرت الاستعادة");
    }
  }

  function handleDeleteCustomer(group: PhoneGroup) {
    try {
      const rep = group.representative;
      apply(deleteCustomer(doc, rep.id), "تم حذف الزبون");
      setSelectedPhone(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حذف الزبون");
    }
  }

  function handleDeleteInvoice(invoiceId: string) {
    try {
      apply(deleteInvoice(doc, invoiceId), "تم حذف الدين");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حذف الدين");
    }
  }

  function handleDeletePayment(paymentId: string) {
    try {
      apply(deletePayment(doc, paymentId), "تم حذف الدفعة");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حذف الدفعة");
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
    if (!apply(pendingRestore, "تمت استعادة النسخة الاحتياطية")) return;
    setPendingRestore(null);
    setSelectedPhone(null);
    setSheet(null);
  }

  return (
    <>
      {selectedGroup ? (
        <CustomerDetail
          doc={doc}
          group={selectedGroup}
          shop={shop}
          onBack={() => setSelectedPhone(null)}
          onApply={apply}
          onOpenSheet={setSheet}
          onArchive={() => handleArchive(selectedGroup)}
          onDeleteCustomer={() => handleDeleteCustomer(selectedGroup)}
          onDeleteInvoice={handleDeleteInvoice}
          onDeletePayment={handleDeletePayment}
        />
      ) : (
        <LedgerList
          doc={doc}
          shop={shop}
          query={query}
          setQuery={setQuery}
          filter={filter}
          setFilter={setFilter}
          sortMode={sortMode}
          cycleSort={cycleSort}
          shown={shown}
          archived={archived}
          archiveOpen={archiveOpen}
          setArchiveOpen={setArchiveOpen}
          totalOutstanding={totalOutstanding}
          debtorCount={debtorCount}
          weekPaid={weekPaid}
          onOpenGroup={(phone) => setSelectedPhone(phone)}
          onQuickPayment={(phone) => setSheet({ kind: "addPayment", phone })}
          onOpenBackup={() => setSheet({ kind: "backup" })}
          onAddCustomer={() => setSheet({ kind: "addCustomer" })}
          onUnarchive={handleUnarchive}
        />
      )}

      <LedgerSheets
        doc={doc}
        shop={shop}
        sheet={sheet}
        onClose={() => setSheet(null)}
        onApply={apply}
        onExport={handleExport}
        onRestoreFile={handleRestoreFile}
        fileRef={fileRef}
      />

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
    </>
  );
}

/** قائمة الأسماء: الملخص + البحث + الشرائح + الترتيب + البطاقات + الأرشيف. */
function LedgerList({ doc, shop, query, setQuery, filter, setFilter, sortMode, cycleSort, shown, archived, archiveOpen, setArchiveOpen, totalOutstanding, debtorCount, weekPaid, onOpenGroup, onQuickPayment, onOpenBackup, onAddCustomer, onUnarchive }: {
  doc: DebtsDoc;
  shop: Shop;
  query: string;
  setQuery: (v: string) => void;
  filter: ListFilter;
  setFilter: (f: ListFilter) => void;
  sortMode: CustomerSortMode;
  cycleSort: () => void;
  shown: PhoneGroup[];
  archived: import("@/lib/debts").DebtCustomer[];
  archiveOpen: boolean;
  setArchiveOpen: (v: boolean) => void;
  totalOutstanding: number;
  debtorCount: number;
  weekPaid: number;
  onOpenGroup: (phone: string) => void;
  onQuickPayment: (phone: string) => void;
  onOpenBackup: () => void;
  onAddCustomer: () => void;
  onUnarchive: (customerId: string) => void;
}) {
  return (
    <main className="space-y-4 px-4 pt-6 pb-24">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold">دفتر الديون</h1>
          <p className="text-base text-muted-foreground">محلّي · يُحفظ على هذا الجهاز فقط</p>
        </div>
        <Button variant="outline" size="icon" className="min-h-11 min-w-11 shrink-0" aria-label="النسخة الاحتياطية" onClick={onOpenBackup}>
          💾
        </Button>
      </div>

      <section className="space-y-2 rounded-2xl bg-[#145C2A] p-4 text-white shadow-soft">
        <h2 className="text-lg font-bold">إجمالي المتبقّي على الزبائن</h2>
        <p className="text-3xl font-extrabold whitespace-nowrap">{formatOldPrimary(totalOutstanding)}</p>
        {/* جولة الإصلاح 1: صف الملخص بلا شرط (المواصفة §3) — «سُدّد هذا
            الأسبوع» يظهر حتى حين الإجمالي 0؛ سطر «دفترك صافٍ» يبقى
            سطراً إضافياً حين لا مبالغ مستحقة. */}
        <p className="text-base text-white/90">
          {debtorCount} عليهم دين · {formatOldPrimary(weekPaid)} سُدّد هذا الأسبوع · ≈ {formatSyp(totalOutstanding)} جديدة
        </p>
        {totalOutstanding === 0 && (
          <p className="text-base text-white/90">لا مبالغ مستحقة — دفترك صافٍ.</p>
        )}
      </section>

      <input
        className={fieldCls}
        placeholder="ابحث بالاسم أو رقم الهاتف"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      <div className="flex flex-wrap items-center gap-2">
        {FILTER_LABELS.map((f) => (
          <Button
            key={f.key}
            variant={filter === f.key ? "default" : "outline"}
            aria-pressed={filter === f.key}
            className="min-h-11"
            onClick={() => setFilter(f.key)}
          >
            {f.label}
          </Button>
        ))}
        <Button variant="outline" className="min-h-11" onClick={cycleSort}>
          الترتيب: {SORT_LABELS[sortMode]}
        </Button>
      </div>

      {/* جولة الإصلاح 1: حالة «لا يوجد زبائن» حين لا نشطين أصلاً (كلهم
          مؤرشفون) وبلا بحث — «لا نتائج مطابقة» للبحث الفعلي فقط. */}
      {doc.customers.length - archived.length === 0 && !query.trim() ? (
        <p className="text-center text-lg text-muted-foreground">لا يوجد زبائن بعد — أضف أول زبون بالاسم ورقم الهاتف.</p>
      ) : shown.length === 0 ? (
        <p className="text-center text-lg text-muted-foreground">لا نتائج مطابقة — جرّب اسماً أو رقماً آخر.</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((g) => (
            <CustomerCard
              key={g.phone}
              doc={doc}
              group={g}
              shopName={shop.name}
              onOpen={() => onOpenGroup(g.phone)}
              onQuickPayment={() => onQuickPayment(g.phone)}
            />
          ))}
        </ul>
      )}

      {archived.length > 0 && (
        <section className="rounded-2xl border border-border bg-card p-4 shadow-soft">
          <Button variant="ghost" className="min-h-11 w-full justify-between text-lg font-bold" onClick={() => setArchiveOpen(!archiveOpen)}>
            أرشيف الزبائن المسدَّدين ({archived.length})
            <span>{archiveOpen ? "▲" : "▼"}</span>
          </Button>
          {archiveOpen && (
            <ul className="mt-2 space-y-2">
              {archived.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 rounded-xl border border-border p-3">
                  <div className="min-w-0">
                    <p className="text-lg font-bold">{c.name}</p>
                    <p className="text-base text-muted-foreground" dir="ltr">{c.phone}</p>
                  </div>
                  <Button variant="outline" className="min-h-11 shrink-0" onClick={() => onUnarchive(c.id)}>
                    استعادة
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <Button size="xl" className="fixed inset-x-4 bottom-4 z-40 h-[52px] shadow-lg" onClick={onAddCustomer}>
        + زبون جديد
      </Button>
    </main>
  );
}

/** بطاقة زبون واحدة لكل رقم هاتف — كلها زر يفتح التفاصيل. */
function CustomerCard({ doc, group, shopName, onOpen, onQuickPayment }: {
  doc: DebtsDoc;
  group: PhoneGroup;
  shopName: string;
  onOpen: () => void;
  onQuickPayment: () => void;
}) {
  const pct = group.invoiced > 0 ? Math.round((group.paid / group.invoiced) * 100) : 0;
  // جولة الإصلاح 1: شارة التأخر عادت — نطاق أقدم دين غير مسدد بين أعضاء
  // المجموعة، تُلحق بسطر «آخر حركة» حين النطاق ≥ 30.
  const bandLabel = overdueBandLabel(groupOverdueBand(doc, group.members.map((c) => c.id)));
  const badge =
    group.status === "owed"
      ? { text: "عليه دين", cls: "bg-red-100 text-[#B42318] dark:bg-red-950 dark:text-red-300" }
      : group.status === "partial"
        ? { text: `سدّد ${pct}٪`, cls: "bg-amber-100 text-[#9A6700] dark:bg-amber-950 dark:text-amber-300" }
        : { text: "✓ مسدِّد", cls: "bg-green-100 text-[#145C2A] dark:bg-green-950 dark:text-green-300" };
  return (
    <li className={`rounded-2xl border border-border bg-card p-3 shadow-soft ${group.status === "settled" ? "opacity-60" : ""}`}>
      <button type="button" onClick={onOpen} className="block w-full text-start">
        <span className="flex items-start justify-between gap-2">
          <span className="min-w-0">
            <span className="block text-lg font-bold">{group.representative.name}</span>
            <span className="block text-base text-muted-foreground" dir="ltr">{group.phone}</span>
          </span>
          <span className={`shrink-0 rounded-full px-2 py-1 text-sm font-bold ${badge.cls}`}>{badge.text}</span>
        </span>
        <span className={`mt-1 block text-2xl font-extrabold whitespace-nowrap ${group.outstanding > 0 ? "text-[#B42318] dark:text-red-400" : "text-[#145C2A] dark:text-green-400"}`}>
          {formatOldPrimary(group.outstanding)}
        </span>
        <span className="block text-sm text-muted-foreground">≈ {formatSyp(group.outstanding)} جديدة</span>
        <span className="mt-2 block h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="نسبة السداد">
          <span className="block h-full rounded-full bg-[#1A7A38]" style={{ width: `${pct}%` }} />
        </span>
        {(group.lastActivity || bandLabel) && (
          <span className="mt-1 block text-sm text-muted-foreground">
            {group.lastActivity ? `آخر حركة: ${group.lastActivity}` : ""}
            {group.lastActivity && bandLabel ? " · " : ""}
            {bandLabel ?? ""}
          </span>
        )}
      </button>
      <span className="mt-2 flex gap-2">
        {group.outstanding > 0 && (
          <Button asChild variant="whatsapp" className="min-h-11 flex-1">
            <a href={debtReminderLink(group.phone, group.representative.name, group.outstanding, shopName)} target="_blank" rel="noopener">تذكير واتساب</a>
          </Button>
        )}
        <Button variant="outline" className="min-h-11 flex-1" onClick={onQuickPayment} aria-label="تسجيل دفعة سريعة">
          + دفعة
        </Button>
      </span>
    </li>
  );
}

/** تفاصيل زبون (مجموعة هاتف): الرصيد + السجل الموحد + الشريط الثابت. */
function CustomerDetail({ doc, group, shop, onBack, onApply, onOpenSheet, onArchive, onDeleteCustomer, onDeleteInvoice, onDeletePayment }: {
  doc: DebtsDoc;
  group: PhoneGroup;
  shop: Shop;
  onBack: () => void;
  onApply: (next: DebtsDoc, okMsg: string) => void;
  onOpenSheet: (s: SheetState) => void;
  onArchive: () => void;
  onDeleteCustomer: () => void;
  onDeleteInvoice: (invoiceId: string) => void;
  onDeletePayment: (paymentId: string) => void;
}) {
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const memberIds = group.members.map((c) => c.id);
  const timeline = buildTimeline(doc, memberIds);
  const pct = group.invoiced > 0 ? Math.round((group.paid / group.invoiced) * 100) : 0;
  const statusText =
    group.status === "settled"
      ? "✓ مسدِّد بالكامل"
      : group.status === "partial"
        ? `سدّد ${pct}٪ من دينه`
        : "لم يسدّد بعد";
  const hasInvoices = group.invoiced > 0;
  const canDelete = group.members.length === 1 && !hasInvoices;
  const rep = group.representative;
  const initial = rep.name.trim().charAt(0) || "؟";

  return (
    <main className="space-y-4 px-4 pt-6 pb-28">
      <div className="flex items-center gap-2">
        <Button variant="outline" className="min-h-11" onClick={onBack}>رجوع</Button>
        <h1 className="text-2xl font-extrabold">تفاصيل الزبون</h1>
      </div>

      <section className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-soft">
        <span className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-[#1A7A38] text-2xl font-extrabold text-white" aria-hidden="true">
          {initial}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xl font-bold">{rep.name}</span>
          <span className="block text-base text-muted-foreground" dir="ltr">{rep.phone}</span>
        </span>
        <a href={`tel:${rep.phone}`} aria-label="اتصال" className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-input bg-background text-xl">📞</a>
        <a href={`https://wa.me/${intlPhone(rep.phone)}`} target="_blank" rel="noopener" aria-label="واتساب" className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-input bg-background text-xl">💬</a>
      </section>

      <section className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold">المتبقّي عليه الآن</h2>
          <span className={`shrink-0 rounded-full px-2 py-1 text-sm font-bold ${group.outstanding > 0 ? "bg-red-100 text-[#B42318] dark:bg-red-950 dark:text-red-300" : "bg-green-100 text-[#145C2A] dark:bg-green-950 dark:text-green-300"}`}>
            {statusText}
          </span>
        </div>
        <p className={`text-[34px] leading-tight font-extrabold whitespace-nowrap ${group.outstanding > 0 ? "text-[#B42318] dark:text-red-400" : "text-[#145C2A] dark:text-green-400"}`}>
          {formatOldPrimary(group.outstanding)}
        </p>
        <p className="text-base text-muted-foreground">≈ {formatSyp(group.outstanding)} بالليرة الجديدة</p>
        <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="نسبة السداد">
          <div className="h-full rounded-full bg-[#1A7A38]" style={{ width: `${pct}%` }} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-muted p-3">
            <p className="text-base text-muted-foreground">إجمالي الديون</p>
            <p className="text-lg font-bold whitespace-nowrap">{formatOldPrimary(group.invoiced)}</p>
          </div>
          <div className="rounded-xl bg-muted p-3">
            <p className="text-base text-muted-foreground">مجموع المدفوع</p>
            <p className="text-lg font-bold whitespace-nowrap">{formatOldPrimary(group.paid)}</p>
          </div>
        </div>
      </section>

      <div className="flex gap-2">
        <Button size="xl" className="flex-[2]" onClick={() => onOpenSheet({ kind: "addPayment", phone: group.phone })}>تسجيل دفعة</Button>
        <Button size="xl" variant="outline" className="flex-1 bg-white dark:bg-card" onClick={() => onOpenSheet({ kind: "addInvoice", phone: group.phone })}>دين جديد</Button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Button variant="outline" className="min-h-11" disabled={group.outstanding === 0} onClick={() => onOpenSheet({ kind: "reminder", phone: group.phone })}>تذكير واتساب</Button>
        <Button variant="outline" className="min-h-11" onClick={() => onOpenSheet({ kind: "statement", phone: group.phone })}>كشف حساب</Button>
        <Button variant="outline" className="min-h-11" onClick={() => onOpenSheet({ kind: "editCustomer", phone: group.phone })}>تعديل الزبون</Button>
      </div>

      {group.status === "settled" && hasInvoices && (
        <Button variant="outline" size="xl" className="w-full" onClick={onArchive}>أرشفة الزبون</Button>
      )}
      {canDelete && (
        <Button variant="outline" size="xl" className="w-full" onClick={() => setConfirm({ kind: "customer", group })}>حذف الزبون</Button>
      )}

      <section className="space-y-2">
        <h2 className="text-xl font-bold">سجلّ الحركات</h2>
        {timeline.length === 0 ? (
          <p className="text-base text-muted-foreground">لا حركات مسجلة بعد.</p>
        ) : (
          <ul className="space-y-2">
            {timeline.map((entry) => {
              const isInvoice = entry.kind === "invoice";
              const remaining = isInvoice ? invoiceRemaining(doc, entry.id) : null;
              return (
                <li key={entry.id} className="space-y-1 rounded-2xl border border-border bg-card p-3 shadow-soft">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-base">
                        <span className={`font-bold ${isInvoice ? "text-[#B42318] dark:text-red-400" : "text-[#145C2A] dark:text-green-400"}`}>
                          {isInvoice ? "دين" : "دفعة"}
                        </span>
                        {" — "}
                        <span className={`whitespace-nowrap font-extrabold ${isInvoice ? "text-[#B42318] dark:text-red-400" : "text-[#145C2A] dark:text-green-400"}`}>
                          {isInvoice ? "−" : "+"} {formatOldPrimary(entry.amount)}
                        </span>
                      </p>
                      <p className="text-sm text-muted-foreground">
                        <span dir="ltr">{entry.date}</span>
                        {" · "}
                        {daysAgoLabel(daysOverdue(entry.date))}
                      </p>
                      {entry.note ? <p className="text-sm text-muted-foreground">{entry.note}</p> : null}
                      <p className="text-sm">الرصيد بعدها: {formatOldPrimary(entry.balanceAfter)}</p>
                    </div>
                    {isInvoice && remaining === entry.amount ? (
                      <Button variant="outline" className="min-h-11 shrink-0" onClick={() => setConfirm({ kind: "invoice", invoiceId: entry.id })}>حذف الدين</Button>
                    ) : !isInvoice ? (
                      <Button variant="outline" className="min-h-11 shrink-0" onClick={() => setConfirm({ kind: "payment", paymentId: entry.id, group })}>حذف الدفعة</Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="fixed inset-x-0 bottom-0 z-40 flex gap-2 border-t border-border bg-background p-3">
        <Button variant="outline" size="xl" className="flex-1" onClick={() => onOpenSheet({ kind: "addInvoice", phone: group.phone })}>+ دين</Button>
        <Button size="xl" className="flex-[2]" onClick={() => onOpenSheet({ kind: "addPayment", phone: group.phone })}>تسجيل دفعة</Button>
      </div>

      <DeleteConfirmDialog
        confirm={confirm}
        doc={doc}
        onClose={() => setConfirm(null)}
        onDeleteCustomer={() => onDeleteCustomer()}
        onDeleteInvoice={(id) => onDeleteInvoice(id)}
        onDeletePayment={(id) => onDeletePayment(id)}
      />
    </main>
  );
}

/** تأكيدات الحذف الثلاثة: دين / دفعة / زبون. */
function DeleteConfirmDialog({ confirm, doc, onClose, onDeleteCustomer, onDeleteInvoice, onDeletePayment }: {
  confirm: ConfirmState | null;
  doc: DebtsDoc;
  onClose: () => void;
  onDeleteCustomer: () => void;
  onDeleteInvoice: (id: string) => void;
  onDeletePayment: (id: string) => void;
}) {
  if (!confirm) return null;
  if (confirm.kind === "customer") {
    const rep = confirm.group.representative;
    return (
      <AlertDialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>هل أنت متأكد من حذف هذا الزبون؟</AlertDialogTitle>
            <AlertDialogDescription>سيُحذف «{rep.name}» نهائياً من دفتر الديون ولا يمكن التراجع عن ذلك.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>تراجع</AlertDialogCancel>
            <AlertDialogAction onClick={onDeleteCustomer}>حذف</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }
  if (confirm.kind === "invoice") {
    const inv = doc.invoices.find((i) => i.id === confirm.invoiceId);
    if (!inv) return null;
    return (
      <AlertDialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>هل أنت متأكد من حذف هذا الدين؟</AlertDialogTitle>
            <AlertDialogDescription>
              سيُحذف دين {formatSyp(inv.amount)} بتاريخ {inv.date} نهائياً ولا يمكن التراجع عن ذلك.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>تراجع</AlertDialogCancel>
            <AlertDialogAction onClick={() => onDeleteInvoice(inv.id)}>حذف</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }
  const payment = doc.payments.find((p) => p.id === confirm.paymentId);
  if (!payment) return null;
  // جولة الإصلاح 1: المتبقي الجديد من مستحق المجموعة المدمج كله
  // (ما تعرضه التفاصيل)، لا من مستحق عضو الدفعة وحده.
  const newOutstanding = confirm.group.outstanding + payment.amount;
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>هل أنت متأكد من حذف هذه الدفعة؟</AlertDialogTitle>
          <AlertDialogDescription>
            سيُحذف مبلغ {formatOldPrimary(payment.amount)} بتاريخ {payment.date} نهائياً. المتبقي الجديد بعد الحذف: {formatOldPrimary(newOutstanding)}.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>تراجع</AlertDialogCancel>
          <AlertDialogAction onClick={() => onDeletePayment(payment.id)}>حذف</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* ---------- الأوراق السفلية ---------- */

/** حقل المبلغ مع مبدّل العملة والمعاينة الحية بالمكافئ. */
function AmountField({ amount, setAmount, currency, setCurrency }: {
  amount: string;
  setAmount: (v: string) => void;
  currency: "old" | "new";
  setCurrency: (c: "old" | "new") => void;
}) {
  const raw = parseAmountInput(amount);
  let preview: { text: string; error: boolean } | null = null;
  if (amount.trim() !== "" && !Number.isNaN(raw)) {
    if (currency === "old") {
      if (raw > 0 && raw < 50) preview = { text: OLD_LT_50_MESSAGE, error: true };
      else if (raw > 0 && Number.isInteger(raw)) preview = { text: `= ${formatSyp(toNewLira(raw))} جديدة`, error: false };
      else if (raw <= 0) preview = { text: "أدخل مبلغاً أكبر من صفر", error: true };
    } else if (raw > 0 && Number.isInteger(raw)) {
      preview = { text: `= ${formatOldPrimary(raw)}`, error: false };
    }
  }
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <input className={fieldCls} placeholder="المبلغ بالليرة" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="العملة">
          <Button type="button" variant={currency === "old" ? "default" : "outline"} className="min-h-11" onClick={() => setCurrency("old")}>ليرة قديمة</Button>
          <Button type="button" variant={currency === "new" ? "default" : "outline"} className="min-h-11" onClick={() => setCurrency("new")}>ليرة جديدة</Button>
        </div>
      </div>
      {preview && (
        <p className={`rounded-xl p-3 text-base ${preview.error ? "bg-red-100 text-[#B42318] dark:bg-red-950 dark:text-red-300" : "bg-green-100 text-[#145C2A] dark:bg-green-950 dark:text-green-300"}`}>
          {preview.text}
        </p>
      )}
    </div>
  );
}

/** يحوّل مدخل مبلغ في ورقة إلى مبلغ جديد مخزَّن (مع م1 وم3). */
function parseSheetAmount(amount: string, currency: "old" | "new"): { amountNew: number; enteredOld?: number } {
  const raw = parseAmountInput(amount);
  if (amount.trim() === "" || Number.isNaN(raw)) throw new RangeError("أدخل المبلغ رقماً صحيحاً");
  if (currency === "old") return { amountNew: convertOldAmount(raw), enteredOld: raw };
  return { amountNew: raw };
}

function LedgerSheets({ doc, shop, sheet, onClose, onApply, onExport, onRestoreFile, fileRef }: {
  doc: DebtsDoc;
  shop: Shop;
  sheet: SheetState | null;
  onClose: () => void;
  onApply: (next: DebtsDoc, okMsg: string) => void;
  onExport: () => Promise<void>;
  onRestoreFile: (f: File | null) => Promise<void>;
  fileRef: React.RefObject<HTMLInputElement | null>;
}) {
  if (!sheet) return null;
  const groupFor = (phone: string) =>
    groupCustomersByPhone(doc).find((g) => g.phone === phone) ?? null;

  return (
    <>
      <AddCustomerSheet
        open={sheet?.kind === "addCustomer"}
        doc={doc}
        onClose={onClose}
        onApply={onApply}
      />
      {sheet?.kind === "addInvoice" && (
        <AddInvoiceSheet
          open
          group={groupFor(sheet.phone)}
          doc={doc}
          onClose={onClose}
          onApply={onApply}
        />
      )}
      {sheet?.kind === "addPayment" && (
        <AddPaymentSheet
          open
          group={groupFor(sheet.phone)}
          doc={doc}
          onClose={onClose}
          onApply={onApply}
        />
      )}
      {sheet?.kind === "editCustomer" && (
        <EditCustomerSheet
          open
          group={groupFor(sheet.phone)}
          doc={doc}
          onClose={onClose}
          onApply={onApply}
        />
      )}
      {sheet?.kind === "reminder" && (
        <ReminderSheet
          open
          group={groupFor(sheet.phone)}
          shopName={shop.name}
          onClose={onClose}
        />
      )}
      {sheet?.kind === "statement" && (
        <StatementSheet
          open
          doc={doc}
          group={groupFor(sheet.phone)}
          shopName={shop.name}
          onClose={onClose}
        />
      )}
      <BackupSheet
        open={sheet?.kind === "backup"}
        onClose={onClose}
        onExport={onExport}
        onRestoreFile={onRestoreFile}
        fileRef={fileRef}
      />
    </>
  );
}

function BottomSheet({ open, title, onClose, children }: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
      <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto rounded-t-3xl">
        <SheetHeader>
          <SheetTitle className="text-xl">{title}</SheetTitle>
        </SheetHeader>
        <div className="space-y-3 pt-4">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

function AddCustomerSheet({ open, doc, onClose, onApply }: {
  open: boolean;
  doc: DebtsDoc;
  onClose: () => void;
  onApply: (next: DebtsDoc, okMsg: string) => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      const { doc: next } = addCustomer(doc, name, phone);
      onApply(next, "تمت إضافة الزبون");
      setName("");
      setPhone("");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر إضافة الزبون");
    }
  }
  return (
    <BottomSheet open={open} title="زبون جديد" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <input className={fieldCls} placeholder="اسم الزبون" value={name} onChange={(e) => setName(e.target.value)} required />
        <input className={fieldCls} placeholder="رقم الهاتف / واتساب" inputMode="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        <Button size="xl" className="h-[52px] w-full">إضافة زبون</Button>
        <Button type="button" variant="outline" size="xl" className="h-[52px] w-full" onClick={onClose}>إلغاء</Button>
      </form>
    </BottomSheet>
  );
}

function AddInvoiceSheet({ open, group, doc, onClose, onApply }: {
  open: boolean;
  group: PhoneGroup | null;
  doc: DebtsDoc;
  onClose: () => void;
  onApply: (next: DebtsDoc, okMsg: string) => void;
}) {
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<"old" | "new">("old");
  const [date, setDate] = useState(() => localDateString(new Date()));
  const [note, setNote] = useState("");
  if (!group) return null;
  function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      const { amountNew, enteredOld } = parseSheetAmount(amount, currency);
      const { doc: next } = addInvoice(doc, group!.representative.id, amountNew, date, {
        ...(note.trim() ? { note } : {}),
        ...(enteredOld != null ? { enteredOld } : {}),
      });
      onApply(next, "تمت إضافة الدين");
      setAmount("");
      setNote("");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر إضافة الدين");
    }
  }
  return (
    <BottomSheet open={open} title="دين جديد" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <AmountField amount={amount} setAmount={setAmount} currency={currency} setCurrency={setCurrency} />
        <label className="block text-lg font-bold">تاريخ الدين
          <input type="date" className={fieldCls} aria-label="تاريخ الدين" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <input className={fieldCls} placeholder="ملاحظة (اختياري)" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} />
        <Button size="xl" className="h-[52px] w-full">إضافة دين</Button>
        <Button type="button" variant="outline" size="xl" className="h-[52px] w-full" onClick={onClose}>إلغاء</Button>
      </form>
    </BottomSheet>
  );
}

function AddPaymentSheet({ open, group, doc, onClose, onApply }: {
  open: boolean;
  group: PhoneGroup | null;
  doc: DebtsDoc;
  onClose: () => void;
  onApply: (next: DebtsDoc, okMsg: string) => void;
}) {
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<"old" | "new">("old");
  const [date, setDate] = useState(() => localDateString(new Date()));
  if (!group) return null;
  // v1.5.20: منع من المنبع — تاريخ الدفعة بين أقدم فاتورة غير مسددة
  // في المجموعة واليوم؛ ورفض المنطق في debts.ts هو الحارس الأخير.
  const minDate = groupOldestUnpaidDate(doc, group.members.map((c) => c.id));
  const today = localDateString(new Date());
  function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      const { amountNew } = parseSheetAmount(amount, currency);
      // جولة الإصلاح 1: دفعة واعية بالمجموعة — الدين قد يكون على عضو
      // غير الممثل، فيوزَّع المبلغ على أعضاء المجموعة بالأقدم أولاً.
      const { doc: next } = addPaymentToGroup(doc, group!.members.map((c) => c.id), amountNew, date);
      onApply(next, "تم تسجيل الدفعة");
      setAmount("");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر تسجيل الدفعة");
    }
  }
  return (
    <BottomSheet open={open} title="تسجيل دفعة" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-base text-muted-foreground">
          المتبقي على الزبون: <span className="whitespace-nowrap font-bold">{formatOldPrimary(group.outstanding)}</span>
        </p>
        <AmountField amount={amount} setAmount={setAmount} currency={currency} setCurrency={setCurrency} />
        <label className="block text-lg font-bold">تاريخ الدفعة
          <input type="date" className={fieldCls} aria-label="تاريخ الدفعة" value={date} min={minDate ?? undefined} max={today} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <Button size="xl" className="h-[52px] w-full">تسجيل دفعة</Button>
        <Button type="button" variant="outline" size="xl" className="h-[52px] w-full" onClick={onClose}>إلغاء</Button>
      </form>
    </BottomSheet>
  );
}

function EditCustomerSheet({ open, group, doc, onClose, onApply }: {
  open: boolean;
  group: PhoneGroup | null;
  doc: DebtsDoc;
  onClose: () => void;
  onApply: (next: DebtsDoc, okMsg: string) => void;
}) {
  const rep = group?.representative;
  const [name, setName] = useState(rep?.name ?? "");
  const [phone, setPhone] = useState(rep?.phone ?? "");
  if (!group || !rep) return null;
  const repId = rep.id;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      // نفس قواعد validateCustomer (مع تطبيع م3)؛ تغيير الهاتف إلى
      // هاتف موجود يدمج العرض فقط (التجميع حسب الهاتف) ولا يمنع الحفظ.
      const clean = validateCustomer(name, phone);
      const customers = doc.customers.map((c) =>
        c.id === repId ? { ...c, name: clean.name, phone: clean.phone } : c,
      );
      onApply({ ...doc, customers }, "تم تعديل الزبون");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر تعديل الزبون");
    }
  };
  return (
    <BottomSheet open={open} title="تعديل الزبون" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <input className={fieldCls} placeholder="اسم الزبون" value={name} onChange={(e) => setName(e.target.value)} required />
        <input className={fieldCls} placeholder="رقم الهاتف / واتساب" inputMode="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        <Button size="xl" className="h-[52px] w-full">حفظ التعديلات</Button>
        <Button type="button" variant="outline" size="xl" className="h-[52px] w-full" onClick={onClose}>إلغاء</Button>
      </form>
    </BottomSheet>
  );
}

function ReminderSheet({ open, group, shopName, onClose }: {
  open: boolean;
  group: PhoneGroup | null;
  shopName: string;
  onClose: () => void;
}) {
  if (!group) return null;
  const msg = reminderMessage(group.phone, group.representative.name, group.outstanding, shopName);
  const link = debtReminderLink(group.phone, group.representative.name, group.outstanding, shopName);
  return (
    <BottomSheet open={open} title="تذكير واتساب" onClose={onClose}>
      <p className="rounded-xl bg-muted p-4 text-lg whitespace-pre-wrap">{msg}</p>
      <Button asChild size="xl" variant="whatsapp" className="h-[52px] w-full">
        <a href={link} target="_blank" rel="noopener">فتح واتساب وإرسال</a>
      </Button>
      <Button type="button" variant="outline" size="xl" className="h-[52px] w-full" onClick={onClose}>إلغاء</Button>
    </BottomSheet>
  );
}

function StatementSheet({ open, doc, group, shopName, onClose }: {
  open: boolean;
  doc: DebtsDoc;
  group: PhoneGroup | null;
  shopName: string;
  onClose: () => void;
}) {
  if (!group) return null;
  const statement = buildStatement(
    doc,
    group.members.map((c) => c.id),
    group.representative.name,
    group.phone,
    shopName,
    localDateString(new Date()),
  );
  const waLink = `https://wa.me/${intlPhone(group.phone)}?text=${encodeURIComponent(statement)}`;
  async function copyStatement() {
    // نجاح النسخ لا يُعلن إلا إن نُسخ فعلاً (كونان).
    const ok = await copyTextToClipboard(statement);
    if (ok) toast.success("تم نسخ الكشف");
    else toast.error("تعذّر نسخ الكشف — انسخه يدوياً من النص أعلاه");
  }
  return (
    <BottomSheet open={open} title="كشف حساب" onClose={onClose}>
      <pre className="rounded-xl bg-muted p-4 text-base whitespace-pre-wrap">{statement}</pre>
      <Button asChild size="xl" variant="whatsapp" className="h-[52px] w-full">
        <a href={waLink} target="_blank" rel="noopener">فتح واتساب وإرسال</a>
      </Button>
      <Button size="xl" variant="outline" className="h-[52px] w-full" onClick={() => void copyStatement()}>نسخ الكشف</Button>
      <Button type="button" variant="outline" size="xl" className="h-[52px] w-full" onClick={onClose}>إلغاء</Button>
    </BottomSheet>
  );
}

function BackupSheet({ open, onClose, onExport, onRestoreFile, fileRef }: {
  open: boolean;
  onClose: () => void;
  onExport: () => Promise<void>;
  onRestoreFile: (f: File | null) => Promise<void>;
  fileRef: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <BottomSheet open={open} title="النسخة الاحتياطية" onClose={onClose}>
      <p className="text-base text-muted-foreground">
        البيانات على جهازك فقط — إن مسحت بيانات التطبيق دون تصدير تضيع الديون نهائياً. صدّر نسخة احتياطية واحتفظ بها في مكان آمن.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="xl" className="h-[52px] flex-1" onClick={() => void onExport()}>تصدير نسخة احتياطية</Button>
        <Button variant="outline" size="xl" className="h-[52px] flex-1" onClick={() => fileRef.current?.click()}>استعادة نسخة احتياطية</Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            e.target.value = "";
            void onRestoreFile(f);
          }}
        />
      </div>
      <Button type="button" variant="outline" size="xl" className="h-[52px] w-full" onClick={onClose}>إلغاء</Button>
    </BottomSheet>
  );
}
