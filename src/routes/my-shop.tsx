import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Camera, Eye, EyeOff, ImagePlus, PackageCheck, PackageX, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { MapBox } from "@/components/market/MapBox";
import { PhotoReminder } from "@/components/market/PhotoReminder";
import { supabase } from "@/integrations/supabase/client";
import { useMyShop } from "@/lib/shop-owner";
import { loadDebts } from "@/lib/local";
import { shopTotals } from "@/lib/debts";
import { CATEGORIES, categoryByName, categoryDescription, UNITS, canRenewProduct, deleteProduct, formatSyp, formatUsd, hasUsdPrice, isExpiringSoon, isProductAvailable, isProductExpired, isShopTemporarilyClosed, isValidExpiryDate, isValidTimeHHMM, markProductRenewed, renewProduct, renewServerBlockedUntil, renewWaitLabel, setProductAvailable, setProductVisible, withPhotoUrls, type Product, type Shop } from "@/lib/market";
import { CancelBookingButton } from "@/components/market/CancelBookingButton";
import { fieldCls } from "@/lib/ui";

export const Route = createFileRoute("/my-shop")({
  head: () => ({
    meta: [
      { title: "دكاني — سوق قرية أبو جرين" },
      { name: "description", content: "سجّل دكانك في سوق أبو جرين وأضف منتجاتك وأسعارك بسهولة." },
      { property: "og:title", content: "دكاني في سوق أبو جرين" },
      { property: "og:description", content: "أضف منتجات دكانك وأسعارها." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MyShop,
});

function MyShop() {
  // (v1.5.14): الاستعلام نفسه، مستخرجاً إلى useMyShop — بلا تغيير سلوك.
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
        <Button size="xl" className="mt-2 w-full" onClick={async () => { const { error } = await supabase.from("shops").delete().eq("id", shop.data!.id); if (error) return void toast.error("تعذر تقديم طلب جديد"); void shop.refetch(); }}>تقديم طلب جديد</Button>
      </main>
      );
  return <Dashboard shop={shop.data} userId={user.id} />;
}

/** فشل تحميل الدكان — يُعاد استخدامه في مسار /debts لحارس الملكية نفسه. */
export function ShopLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="space-y-4 px-4 pt-10 text-center">
      <p className="text-5xl">⚠️</p>
      <h1 className="text-2xl font-extrabold">تعذّر تحميل بيانات دكانك</h1>
      <p className="text-lg text-muted-foreground">حدث خطأ أثناء جلب بيانات الدكان. أعد المحاولة بعد قليل.</p>
      <Button size="xl" className="w-full" onClick={onRetry}>إعادة المحاولة</Button>
    </main>
  );
}

/** تسجيل دكان جديد — يُعاد استخدامه في مسار /debts لحارس الملكية نفسه. */
export function RegisterShop({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: "", owner_name: "", phone: "", address: "", open_time: "08:00", close_time: "21:00" });
  const [pin, setPin] = useState<[number, number] | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!pin && !f.address.trim()) return void toast.error("حدد الموقع على الخريطة أو اكتب العنوان");
    setBusy(true);
    // فحص وجود سابق (كونان): تسجيل من تبويبين/جهازين كان يخلق
    // دكانين لنفس المالك فيقفل «دكاني». القيد الفريد على الخادم
    // (ترحيل 0016) هو الحارس الأخير ورسالته تُترجم هنا بصدق.
    const { data: existing, error: checkError } = await supabase
      .from("shops").select("id").eq("owner_id", userId).limit(1);
    if (!checkError && existing && existing.length > 0) {
      setBusy(false);
      toast.error("لديك دكان مسجّل أصلاً — حدّث الصفحة لعرضه");
      qc.invalidateQueries({ queryKey: ["my-shop"] });
      return;
    }
    const { error } = await supabase.from("shops").insert({
      ...f, phone: f.phone.replace(/\D/g, ""), owner_id: userId, lat: pin?.[0] ?? null, lng: pin?.[1] ?? null,
    });
    setBusy(false);
    if (error) {
      const dup = /duplicate|unique/i.test(error.message ?? "");
      return void toast.error(dup ? "لديك دكان مسجّل أصلاً — حدّث الصفحة لعرضه" : "تعذر تسجيل الدكان");
    }
    toast.success("تم إرسال الدكان للموافقة");
    qc.invalidateQueries({ queryKey: ["my-shop"] });
  }

  return (
    <main className="space-y-4 px-4 pt-6">
      <h1 className="text-2xl font-extrabold">تسجيل دكان جديد</h1>
      <form onSubmit={submit} className="space-y-3">
        <input className={fieldCls} placeholder="اسم الدكان" value={f.name} onChange={set("name")} required />
        <input className={fieldCls} placeholder="اسم صاحب الدكان" value={f.owner_name} onChange={set("owner_name")} required />
        <input className={fieldCls} placeholder="رقم الهاتف / واتساب" inputMode="tel" dir="ltr" value={f.phone} onChange={set("phone")} required />
        <input className={fieldCls} placeholder="العنوان، مثل: الشارع الرئيسي قرب الجامع" value={f.address} onChange={set("address")} />
        <p className="text-lg font-bold">أو اضغط على الخريطة لتحديد مكان الدكان:</p>
        <MapBox height={240} picked={pin} onPick={setPin} />
        <div className="grid grid-cols-2 gap-2">
          <label className="text-lg font-bold">يفتح<input type="time" className={fieldCls} value={f.open_time} onChange={set("open_time")} /></label>
          <label className="text-lg font-bold">يغلق<input type="time" className={fieldCls} value={f.close_time} onChange={set("close_time")} /></label>
        </div>
        <Button size="xl" className="w-full" disabled={busy}>إرسال للموافقة</Button>
      </form>
    </main>
  );
}

type Draft = { id?: string; name: string; category: string; description: string; unit: string; price_syp: string; price_usd: string; stock: string; photo_url: string | null; condition: string; expiry_date: string; prevPriceSyp?: number; prevOldPriceSyp?: number | null };
const empty: Draft = { name: "", category: "خضار", description: "", unit: "كغ", price_syp: "", price_usd: "", stock: "", photo_url: null, condition: "new", expiry_date: "" };

/**
 * يبدّل ظهور منتج ويُظهر خطأً عربياً عند الفشل بدل التحديث الصامت
 * (الفشل قبل هذا كان يحدّث القائمة فقط وكأن التبديل نجح).
 */
export async function toggleProductVisibility(p: Product, onDone: () => void): Promise<void> {
  const res = await setProductVisible(p, !p.visible);
  if (!res.ok) return void toast.error("تعذّر تغيير ظهور المنتج");
  onDone();
}

/**
 * مبدّل توفر المنتج بضغطة واحدة (79 — v1.5.11): متوفر / نافد.
 * يقلب مبدّل is_available نفسه — لا الكمية ولا التوفر المشتق
 * (كمية صفر تبقي المنتج نافداً ولو كان المبدّل مفتوحاً). الكمية
 * لا تُمسّ أبداً، فإعادة المبدّل تعيد المنتج كما كان. الفشل يُظهر
 * خطأً عربياً ولا يحدّث القائمة.
 */
export async function toggleProductAvailability(p: Product, onDone: () => void): Promise<void> {
  const next = p.is_available === false; // كان نافداً بالمبدّل → يعود متوفراً.
  const res = await setProductAvailable(p, next);
  if (!res.ok) return void toast.error("تعذّر تغيير توفر المنتج");
  toast.success(next ? "عاد المنتج متوفراً للمشترين" : "صار المنتج نافداً — لن يظهر كمتاح للمشترين");
  onDone();
}

/**
 * جدّد منتجاً (مرة واحدة كل 24 ساعة): يلمس updated_at فيرفع المنتج إلى
 * أعلى قائمة «وصل حديثاً». الحد يُفرض من الخادم نفسه أولاً (updated_at
 * قبل أقل من 24 ساعة يرفض مع موعد الإتاحة — متابعة v1.5.8 رقم 2)،
 * وlocalStorage طبقة إضافية؛ فشل الخادم لا يسجّل تجديداً فتبقى المحاولة متاحة.
 */
export async function renewProductForOwner(p: Product, onDone: () => void): Promise<void> {
  const blockedUntil = renewServerBlockedUntil(p);
  if (blockedUntil != null)
    return void toast.error(`جدّدت هذا المنتج اليوم — يمكنك تجديده مجدداً ${renewWaitLabel(blockedUntil)}`);
  if (!canRenewProduct(p.id)) return void toast.error("جدّدت هذا المنتج اليوم — يمكنك تجديده مجدداً غداً");
  const res = await renewProduct(p);
  if (!res.ok)
    return void toast.error(res.error === "renew-too-soon" ? "جدّدت هذا المنتج اليوم — يمكنك تجديده مجدداً غداً" : "تعذّر تجديد المنتج");
  markProductRenewed(p.id);
  toast.success("تم تجديد المنتج — ظهر في أعلى «وصل حديثاً»");
  onDone();
}

function Dashboard({ shop, userId }: { shop: Shop; userId: string }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const products = useQuery({
    queryKey: ["my-products", shop.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("products").select("*").eq("shop_id", shop.id).order("name");
      if (error) throw error;
      return withPhotoUrls(data as Product[]);
    },
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["my-products"] });
    qc.invalidateQueries({ queryKey: ["offers"] });
  };
  async function toggle(p: Product) {
    await toggleProductVisibility(p, refresh);
  }
  async function toggleAvailability(p: Product) {
    await toggleProductAvailability(p, refresh);
  }
  async function renew(p: Product) {
    await renewProductForOwner(p, refresh);
  }
  function startEdit(p: Product) {
    setDraft({ id: p.id, name: p.name, category: p.category, description: p.description ?? "", unit: p.unit, price_syp: String(p.price_syp), price_usd: String(p.price_usd), stock: String(p.stock), photo_url: p.photo_url, condition: p.condition ?? "new", expiry_date: p.expiry_date ?? "", prevPriceSyp: p.price_syp, prevOldPriceSyp: p.old_price_syp ?? null });
  }

  return (
    <main className="space-y-4 px-4 pt-6">
      <h1 className="text-2xl font-extrabold">🏪 {shop.name}</h1>
      {isShopTemporarilyClosed(shop) && shop.closed_until && Date.parse(shop.closed_until) - Date.now() < 24 * 3600_000 && (
        <p className="rounded-2xl border border-accent bg-card p-3 text-center text-lg font-bold">⏰ دكانك مغلق مؤقتاً ويعود {shop.closed_until.slice(0, 10)} — تذكير هادئ قبل العودة بيوم.</p>
      )}
      <HoursForm shop={shop} userId={userId} />
      <ShopStatusForm shop={shop} userId={userId} />
      <ShopStats shopId={shop.id} products={products.data ?? []} />
      <ShopBookings shopId={shop.id} />
      <ShopWaitlist shopId={shop.id} products={products.data ?? []} />
      <DebtsSummaryCard scope={{ userId, shopId: shop.id }} />
      {!draft && (
        <Button size="xl" className="w-full" onClick={() => setDraft(empty)}><Plus /> إضافة منتج</Button>
      )}
      {draft && <ProductForm draft={draft} shopId={shop.id} userId={userId} onDone={() => { setDraft(null); refresh(); }} />}
      <ul className="space-y-2">
        {products.data?.map((p) => (
          <MyShopProductCard
            key={p.id}
            product={p}
            shopId={shop.id}
            onRenew={renew}
            onEdit={startEdit}
            onToggleAvailability={toggleAvailability}
            onToggleVisibility={toggle}
            onDeleted={refresh}
          />
        ))}
      </ul>
    </main>
  );
}

/**
 * بطاقة ملخص «دفتر الديون» (v1.5.14): إجمالي المستحق + عدد الزبائن
 * المدينين + عدد المتأخرين 30 يوماً فأكثر، مع رابط إلى /debts.
 * تظهر فقط داخل Dashboard — أي لدكان معتمَد حصراً — فهي محجوبة
 * تلقائياً عن غير المالكين وعن الدكان قيد الانتظار والمرفوض.
 * البيانات محلية على الجهاز؛ تُقرأ هنا للعرض فقط.
 */
function DebtsSummaryCard({ scope }: { scope: { userId: string; shopId: string } }) {
  const [doc] = useState(() => loadDebts(scope));
  const t = shopTotals(doc);
  return (
    <section className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
      <h2 className="text-xl font-bold">📒 دفتر الديون</h2>
      {t.totalOutstanding > 0 ? (
        <>
          <p className="text-lg">
            إجمالي المبالغ المستحقة على الزبائن:{" "}
            <span className="whitespace-nowrap font-bold">{formatSyp(t.totalOutstanding)}</span>
          </p>
          <p className="text-base text-muted-foreground">
            زبائن مدينون: {t.debtorCount} · متأخرون 30 يوماً فأكثر: {t.overdue30Count}
          </p>
        </>
      ) : (
        <p className="text-base text-muted-foreground">لا مبالغ مستحقة — دفترك صافٍ.</p>
      )}
      <p className="text-sm text-muted-foreground">البيانات على جهازك فقط — صدّر نسخة احتياطية من صفحة الدفتر.</p>
      <Button asChild size="xl" className="w-full"><Link to="/debts">فتح دفتر الديون</Link></Button>
    </section>
  );
}

/**
 * بطاقة منتج في «دكاني» (182 — v1.5.13): صف نص كامل العرض فوقه، وصف
 * إجراءات مستقل تحته. قبل هذا كانت الأزرار الخمسة في صف النص نفسه
 * (صورة 64 + 5×48 + فجوات = 376 بكسل في 304 متاحة على عرض 360)
 * فينهار عمود النص إلى ~صفر ويلتف السعر والتاريخ كلمةً كلمةً. السعر
 * والتاريخ nowrap؛ والدولار مخفي حين يكون أقل من سنت (183).
 */
export function MyShopProductCard({ product: p, shopId, onRenew, onEdit, onToggleAvailability, onToggleVisibility, onDeleted }: {
  product: Product & { photoSrc?: string | null };
  shopId: string;
  onRenew: (p: Product) => void;
  onEdit: (p: Product) => void;
  onToggleAvailability: (p: Product) => void;
  onToggleVisibility: (p: Product) => void;
  onDeleted: () => void;
}) {
  return (
    <li className={`space-y-2 rounded-2xl border border-border bg-card p-3 shadow-soft ${p.visible ? "" : "opacity-60"}`}>
      <div className="flex items-start gap-3">
        {p.photoSrc ? <img src={p.photoSrc} alt="" className="size-16 shrink-0 rounded-xl object-cover" /> : <div className="flex size-16 shrink-0 items-center justify-center rounded-xl bg-secondary text-2xl">🧺</div>}
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold">{p.name} {!p.visible && <span className="text-sm">(مخفي)</span>}</p>
          {p.description ? <p className="text-sm text-muted-foreground">{p.description}</p> : null}
          <p className="text-base">
            {p.old_price_syp != null && p.old_price_syp > p.price_syp && (
              <span className="me-2 whitespace-nowrap text-sm text-muted-foreground line-through">{formatSyp(p.old_price_syp)}</span>
            )}{" "}
            {/* (181/183 — v1.5.13): كل سعر وحدة nowrap مستقلة؛ والدولار
                مخفي حين يكون أقل من سنت، والوحدة تبقى ملتصقة بالسعر
                الظاهر بلا «/» معلّقة ولا «$0.00». */}
            {hasUsdPrice(p.price_usd) ? (
              <>
                <span className="whitespace-nowrap">{formatSyp(p.price_syp)}</span>{" "}
                <span className="whitespace-nowrap">· {formatUsd(p.price_usd)} / {p.unit}</span>
              </>
            ) : (
              <span className="whitespace-nowrap">{formatSyp(p.price_syp)} / {p.unit}</span>
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            الكمية: {p.stock}{p.condition === "used" ? " · مستعمل" : ""}{p.expiry_date ? <> · ينتهي <span className="whitespace-nowrap" dir="ltr">{p.expiry_date}</span></> : ""}
          </p>
          <p className={`text-sm font-bold ${isProductAvailable(p) ? "text-muted-foreground" : "text-destructive"}`}>
            {isProductAvailable(p) ? "متوفر للمشترين" : "نافد حالياً — لا يظهر كمتاح للمشترين"}
          </p>
          {p.expiry_date && isExpiringSoon(p) && <p className="text-sm font-bold text-destructive">⏳ قارب على الانتهاء — خفّض سعره بدل رميه</p>}
          {p.expiry_date && isProductExpired(p) && <p className="text-sm font-bold text-destructive">منتهٍ — مخفي عن المشترين حتى تحدّثه</p>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="icon" className="size-12" aria-label="جدّد" title={renewServerBlockedUntil(p) != null ? `يمكنك تجديده مجدداً ${renewWaitLabel(renewServerBlockedUntil(p)!)}` : "جدّد المنتج — مرة في اليوم، يرفعه إلى أعلى «وصل حديثاً»"} disabled={!canRenewProduct(p.id) || renewServerBlockedUntil(p) != null} onClick={() => onRenew(p)}>
          <RefreshCw />
        </Button>
        <Button variant="outline" size="icon" className="size-12" aria-label="تعديل" onClick={() => onEdit(p)}>
          <Pencil />
        </Button>
        <Button variant="outline" size="icon" className="size-12" aria-label={p.is_available === false ? "تعليم كمتوفر" : "تعليم كنافد"} title={p.is_available === false ? "المنتج نافد بالمبدّل — اضغط ليعرض كمتوفر" : "اضغط لتعليم المنتج كنافد (الكمية لا تتغير)"} onClick={() => onToggleAvailability(p)}>
          {p.is_available === false ? <PackageX /> : <PackageCheck />}
        </Button>
        <Button variant="outline" size="icon" className="size-12" aria-label={p.visible ? "إخفاء" : "إظهار"} onClick={() => onToggleVisibility(p)}>
          {p.visible ? <Eye /> : <EyeOff />}
        </Button>
        <DeleteProductButton product={p} shopId={shopId} onDeleted={onDeleted} />
      </div>
      <PhotoReminder productId={p.id} updatedAt={p.updated_at} hasPhoto={!!p.photo_url} onUpdateNow={() => onEdit(p)} />
    </li>
  );
}

/** زر حذف منتج مع تأكيد قبل الحذف: لا يُستدعى الحذف إلا بعد ضغط «حذف» في نافذة التأكيد، ولا يُزال الصف قبل تأكيد الخادم. */
export function DeleteProductButton({ product, shopId, onDeleted }: { product: Product; shopId: string; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  async function confirmDelete() {
    setBusy(true);
    const res = await deleteProduct({ id: product.id, shop_id: shopId, photo_url: product.photo_url });
    setBusy(false);
    if (!res.ok) return void toast.error("تعذّر حذف المنتج");
    toast.success("تم حذف المنتج");
    onDeleted();
  }
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="icon" className="size-12" aria-label="حذف" disabled={busy}>
          <Trash2 />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>هل أنت متأكد من حذف هذا المنتج؟</AlertDialogTitle>
          <AlertDialogDescription>سيُحذف «{product.name}» نهائياً من دكانك ولا يمكن التراجع عن ذلك.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>إلغاء</AlertDialogCancel>
          <AlertDialogAction onClick={confirmDelete} disabled={busy}>حذف</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** تعديل ساعات العمل — للمالك فقط: لوحة التحكم لا تظهر إلا لصاحب الدكان الموافق عليه. */
function HoursForm({ shop, userId }: { shop: Shop; userId: string }) {
  const qc = useQueryClient();
  // open_time/close_time من نوع time في Supabase قد يصلان بصيغة "08:00:00"، فنأخذ HH:MM فقط.
  const [open, setOpen] = useState(shop.open_time.slice(0, 5));
  const [close, setClose] = useState(shop.close_time.slice(0, 5));
  const [busy, setBusy] = useState(false);
  const changed = open !== shop.open_time.slice(0, 5) || close !== shop.close_time.slice(0, 5);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!isValidTimeHHMM(open) || !isValidTimeHHMM(close))
      return void toast.error("أدخل ساعة صحيحة بصيغة HH:MM");
    // أي زوج فتح/إغلاق مسموح، بما فيه الإغلاق بعد منتصف الليل — isOpenAt يعالج ذلك.
    setBusy(true);
    const { data, error } = await supabase
      .from("shops")
      .update({ open_time: open, close_time: close })
      .eq("id", shop.id)
      .eq("owner_id", userId)
      .select("id");
    setBusy(false);
    if (error || !data?.length) return void toast.error("تعذر حفظ ساعات العمل");
    toast.success("تم حفظ ساعات العمل");
    qc.invalidateQueries({ queryKey: ["my-shop"] });
    qc.invalidateQueries({ queryKey: ["shops"] });
    qc.invalidateQueries({ queryKey: ["offers"] });
  }

  return (
    <form onSubmit={save} className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
      <h2 className="text-xl font-bold">🕒 ساعات العمل</h2>
      <p className="text-base text-muted-foreground">تظهر للزبائن مع حالة «مفتوح الآن / مغلق الآن». يمكن أن يكون الإغلاق بعد منتصف الليل.</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-lg font-bold">يفتح<input type="time" className={fieldCls} value={open} onChange={(e) => setOpen(e.target.value)} required /></label>
        <label className="text-lg font-bold">يغلق<input type="time" className={fieldCls} value={close} onChange={(e) => setClose(e.target.value)} required /></label>
      </div>
      <Button size="xl" className="w-full" disabled={busy || !changed}>حفظ ساعات العمل</Button>
    </form>
  );
}

/**
 * يتحقق من أسعار المنتج وكميته قبل الحفظ، ويرجع رسالة خطأ عربية أو null.
 * السعر بالليرة والكمية إلزاميان ويجب أن يكونا رقمين غير سالبين؛
 * السعر بالدولار اختياري (فارغ = 0) لأن التطبيق لا يملك سعر صرف لحسابه من الليرة،
 * وإن كُتب فيجب أن يكون رقماً غير سالب. لا يُقارب أي قيمة بصمت إلى 0.
 */
export function validateProductDraft(d: Pick<Draft, "price_syp" | "price_usd" | "stock" | "expiry_date">): string | null {
  const syp = Number(d.price_syp);
  if (d.price_syp.trim() === "" || Number.isNaN(syp)) return "أدخل السعر بالليرة رقماً صحيحاً";
  if (syp < 0) return "السعر بالليرة لا يمكن أن يكون سالباً";
  if (d.price_usd.trim() !== "") {
    const usd = Number(d.price_usd);
    if (Number.isNaN(usd)) return "أدخل السعر بالدولار رقماً صحيحاً";
    if (usd < 0) return "السعر بالدولار لا يمكن أن يكون سالباً";
  }
  const stock = Number(d.stock);
  if (d.stock.trim() === "" || Number.isNaN(stock)) return "أدخل الكمية المتوفرة رقماً صحيحاً";
  if (stock < 0) return "الكمية لا يمكن أن تكون سالبة";
  if (d.expiry_date.trim() !== "" && !isValidExpiryDate(d.expiry_date.trim()))
    return "أدخل تاريخ انتهاء صحيحاً (YYYY-MM-DD) وليس في الماضي";
  return null;
}

function ProductForm({ draft, shopId, userId, onDone }: { draft: Draft; shopId: string; userId: string; onDone: () => void }) {
  const [d, setD] = useState(draft);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const catDesc = categoryDescription(d.category);
  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setD({ ...d, [k]: e.target.value });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const invalid = validateProductDraft(d);
    if (invalid) return void toast.error(invalid);
    setBusy(true);
    let photo_url = d.photo_url;
    if (file) {
      const path = `${userId}/${Date.now()}-${file.name.replace(/[^\w.]/g, "")}`;
      const up = await supabase.storage.from("product-photos").upload(path, file, { contentType: file.type });
      if (up.error) { setBusy(false); return void toast.error("تعذر رفع الصورة"); }
      photo_url = path;
    }
    const row = {
      name: d.name.trim(), category: d.category, description: d.description.trim() || null, unit: d.unit,
      // الأسعار والكمية تحقق منها validateProductDraft أعلاه، فلا حاجة لـ || 0 الصامت.
      price_syp: Number(d.price_syp), price_usd: d.price_usd.trim() === "" ? 0 : Number(d.price_usd), stock: Number(d.stock),
      photo_url, updated_at: new Date().toISOString(),
      condition: d.condition,
      expiry_date: d.expiry_date.trim() || null,
      // السعر قبل الخصم (93): لا حقل حرّ أبداً — يُؤخذ من السجل السابق
      // فقط: عند تعديل منتج وتخفيض سعره يُحفظ السعر القديم تلقائياً،
      // وعند رفع السعر أو تساويه يُمسح. سعر قديم مختلق يدمّر ثقة السوق.
      // الخادم (0012) يشتقها من السجل ويتجاهل هذه القيمة؛ تُرسل مطابقة
      // للاشتقاق نفسه حتى يبقى السلوك صحيحاً قبل تطبيق الترحيل أيضاً:
      // تخفيض ⇒ السعر السابق، رفع ⇒ مسح، سعر ثابت ⇒ بقاء الخصم القائم
      // (كان تعديل الاسم وحده يمسحه صامتاً).
      old_price_syp:
        d.id && d.prevPriceSyp != null && Number(d.price_syp) < d.prevPriceSyp
          ? d.prevPriceSyp
          : d.id && d.prevPriceSyp != null && Number(d.price_syp) === d.prevPriceSyp &&
              d.prevOldPriceSyp != null && d.prevOldPriceSyp > Number(d.price_syp)
            ? d.prevOldPriceSyp
            : null,
    };
    // عمود description موجود في المخطط الحي (تهجير 0006 في المستودع
    // والـjournal + types.ts المولَّد من الحي) — لا مسار احتياط له بعد
    // الآن (البند 78). أما الأعمدة الجديدة (condition/expiry_date/
    // old_price_syp من تهجير 0008) فتُحفظ مع احتياط مؤقت واحد: إن لم
    // تُطبَّق حياً بعد يُعاد الحفظ بدونها مع تنبيه صادق.
    const saveRow = (withNewColumns: boolean) => {
      const { condition: _c, expiry_date: _e, old_price_syp: _o, ...rest } = row;
      const payload = withNewColumns ? row : rest;
      return d.id
        ? supabase.from("products").update(payload).eq("id", d.id).select("id")
        : supabase.from("products").insert({ ...payload, shop_id: shopId });
    };
    let res = await saveRow(true);
    let savedWithoutNewColumns = false;
    if (res.error && /condition|expiry_date|old_price_syp/.test(res.error.message)) {
      res = await saveRow(false);
      savedWithoutNewColumns = true;
    }
    setBusy(false);
    if (res.error) return void toast.error("تعذر الحفظ");
    // تعديل منتج بصفر صفوف (حُذف/منعته السياسة) ليس حفظاً.
    if (d.id && !(res as { data?: unknown[] }).data?.length)
      return void toast.error("تعذر الحفظ — لم يُحدَّث المنتج");
    toast.success(savedWithoutNewColumns ? "تم الحفظ، لكن الحقول الجديدة (الحالة/الانتهاء/السعر القديم) تحتاج تطبيق الترحيل في قاعدة البيانات" : "تم الحفظ");
    onDone();
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-2xl border-2 border-primary bg-card p-4">
      <h2 className="text-xl font-bold">{d.id ? "تعديل المنتج" : "منتج جديد"}</h2>
      <input className={fieldCls} placeholder="اسم المنتج، مثل بطاطا" value={d.name} onChange={set("name")} required />
      <div className="grid grid-cols-2 gap-2">
        <select className={fieldCls} value={d.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c.name}>{c.name}</option>)}</select>
        <select className={fieldCls} value={d.unit} onChange={set("unit")}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
      </div>
      {catDesc ? <p className="text-base text-muted-foreground">{catDesc}</p> : null}
      {d.category === "أخرى" && (
        <label className="block text-lg font-bold">وصف المنتج (يكتبه البائع)
          <textarea className={fieldCls} rows={3} placeholder="اكتب وصفاً قصيراً للمنتج، مثل نوعه وحجمه واستخدامه" value={d.description} onChange={set("description")} required />
        </label>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="text-lg font-bold">السعر بالليرة<input className={fieldCls} inputMode="decimal" value={d.price_syp} onChange={set("price_syp")} required /></label>
        <label className="text-lg font-bold">السعر بالدولار (اختياري)<input className={fieldCls} inputMode="decimal" value={d.price_usd} onChange={set("price_usd")} /></label>
      </div>
      {d.id && d.prevPriceSyp != null && Number(d.price_syp) < d.prevPriceSyp && (
        <p className="text-base text-muted-foreground">عند الحفظ سيظهر السعر القديم {formatSyp(d.prevPriceSyp)} مشطوباً بجانب السعر الجديد — يُؤخذ من سعرك السابق تلقائياً.</p>
      )}
      <label className="block text-lg font-bold">الكمية المتوفرة<input className={fieldCls} inputMode="decimal" value={d.stock} onChange={set("stock")} required /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-lg font-bold">الحالة
          <select className={fieldCls} value={d.condition} onChange={set("condition")}>
            <option value="new">جديد</option>
            <option value="used">مستعمل</option>
          </select>
        </label>
        <label className="text-lg font-bold">تاريخ انتهاء الصلاحية (اختياري — للمواد الغذائية)
          <input type="date" className={fieldCls} value={d.expiry_date} onChange={set("expiry_date")} />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-input text-lg font-bold">
          <Camera className="size-5" /> الكاميرا
          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label className="flex h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-input text-lg font-bold">
          <ImagePlus className="size-5" /> المعرض
          <input type="file" accept="image/*" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
      </div>
      {file && <p className="text-base text-muted-foreground">📷 {file.name}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Button size="xl" disabled={busy}>حفظ</Button>
        <Button size="xl" type="button" variant="outline" onClick={onDone}>إلغاء</Button>
      </div>
    </form>
  );
}

/* ---------- الإغلاق المؤقت + لوحة الإعلانات (101 + 102) ---------- */

import { isValidAnnouncement, tempClosedLabel, CLOSED_MESSAGE_MAX_LENGTH, isValidClosedMessage } from "@/lib/market";
import { BOOKING_STATUS_LABEL, type BookingStatus } from "@/lib/local";

/**
 * وضع «مغلق مؤقتاً» + سطر الإعلان — للمالك فقط. تاريخ العودة إلزامي
 * عند التفعيل، وعند حلوله يعود الدكان مفتوحاً تلقائياً (isShopTemporarilyClosed).
 * الإعلان سطر واحد ≤140 حرفاً بلا روابط، يُستبدل لا يتراكم.
 * الأعمدة من تهجير 0007؛ قبل تطبيقه حياً يفشل الحفظ برسالة صادقة.
 */
function ShopStatusForm({ shop, userId }: { shop: Shop; userId: string }) {
  const qc = useQueryClient();
  const [tempClosed, setTempClosed] = useState(!!shop.temp_closed);
  const [message, setMessage] = useState(shop.closed_message ?? "");
  const [until, setUntil] = useState(shop.closed_until?.slice(0, 10) ?? "");
  const [announcement, setAnnouncement] = useState(shop.announcement ?? "");
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (tempClosed && !until) return void toast.error("حدد تاريخ العودة — إلزامي عند الإغلاق المؤقت");
    if (tempClosed && until && Date.parse(until) < Date.now() - 24 * 3600_000)
      return void toast.error("تاريخ العودة في الماضي — حدد تاريخاً قادماً");
    // رسالة الإغلاق حتى 140 حرفاً مثل الإعلان (D5) — رفض صادق،
    // والحقل نفسه يمنع الكتابة فوق الحد (maxLength أدناه).
    if (tempClosed && !isValidClosedMessage(message))
      return void toast.error(`رسالة الإغلاق حتى ${CLOSED_MESSAGE_MAX_LENGTH} حرفاً — اختصرها`);
    if (announcement.trim() && !isValidAnnouncement(announcement))
      return void toast.error("الإعلان سطر واحد حتى 140 حرفاً وبلا روابط");
    setBusy(true);
    const { data, error } = await supabase
      .from("shops")
      .update({
        temp_closed: tempClosed,
        closed_message: tempClosed ? message.trim() || null : null,
        closed_until: tempClosed ? until || null : null,
        announcement: announcement.trim() || null,
      })
      .eq("id", shop.id)
      .eq("owner_id", userId)
      .select("id");
    setBusy(false);
    if (!error && !data?.length) return void toast.error("تعذّر الحفظ — لم يُحدَّث الدكان");
    if (error) {
      if (/temp_closed|closed_message|closed_until|announcement/.test(error.message))
        return void toast.error("هذه الحقول تحتاج تطبيق الترحيل في قاعدة البيانات أولاً");
      return void toast.error("تعذّر الحفظ");
    }
    toast.success("تم الحفظ");
    qc.invalidateQueries({ queryKey: ["my-shop"] });
    qc.invalidateQueries({ queryKey: ["shops"] });
    qc.invalidateQueries({ queryKey: ["shop", shop.id] });
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-soft">
      <h2 className="text-xl font-bold">⏸️ الإغلاق المؤقت ولوحة الإعلانات</h2>
      {shop.temp_closed && <p className="text-base font-bold text-destructive">{tempClosedLabel(shop)}</p>}
      <label className="flex items-center gap-2 text-lg font-bold">
        <input type="checkbox" className="size-6" checked={tempClosed} onChange={(e) => setTempClosed(e.target.checked)} />
        دكاني مغلق مؤقتاً
      </label>
      {tempClosed && (
        <>
          <input className={fieldCls} placeholder="رسالة قصيرة، مثل: مسافر — أعود يوم الأحد" maxLength={CLOSED_MESSAGE_MAX_LENGTH} value={message} onChange={(e) => setMessage(e.target.value)} />
          <p className="text-sm text-muted-foreground">{message.length}/{CLOSED_MESSAGE_MAX_LENGTH} — حتى {CLOSED_MESSAGE_MAX_LENGTH} حرفاً.</p>
          <label className="block text-lg font-bold">تاريخ العودة (إلزامي)
            <input type="date" className={fieldCls} value={until} onChange={(e) => setUntil(e.target.value)} required />
          </label>
          <p className="text-base text-muted-foreground">أثناء الإغلاق تتوقف أزرار الحجز والتواصل عن دكانك، وتبقى صفحته ظاهرة مع رسالتك. عند حلول تاريخ العودة يعود مفتوحاً تلقائياً.</p>
        </>
      )}
      <label className="block text-lg font-bold">لوحة الإعلانات — سطر واحد يظهر أعلى صفحة دكانك (يُستبدل لا يتراكم)
        <input className={fieldCls} placeholder="مثل: وصل خبز طازج اليوم" maxLength={140} value={announcement} onChange={(e) => setAnnouncement(e.target.value)} />
      </label>
      <p className="text-sm text-muted-foreground">{announcement.length}/140 — بلا روابط.</p>
      <Button size="xl" className="w-full" disabled={busy}>حفظ</Button>
    </form>
  );
}

/* ---------- إحصائيات المالك (111 — 3 أرقام فقط) ---------- */

type ShopStatRow = { product_id: string; kind: string };

/** 3 أرقام لكل منتج (مشاهدات/حفظ/ضغطات تواصل) للمالك وحده، بلا رسوم ولا أسماء. */
function ShopStats({ shopId, products }: { shopId: string; products: Product[] }) {
  const stats = useQuery({
    queryKey: ["shop-stats", shopId],
    queryFn: async () => {
      const { data, error } = await supabase.from("product_events").select("product_id, kind").eq("shop_id", shopId);
      if (error) throw error;
      return (data ?? []) as ShopStatRow[];
    },
  });
  if (stats.isError) return null;
  const counts = new Map<string, { view: number; save: number; contact: number }>();
  for (const r of stats.data ?? []) {
    const c = counts.get(r.product_id) ?? { view: 0, save: 0, contact: 0 };
    if (r.kind === "view") c.view++;
    else if (r.kind === "save") c.save++;
    else if (r.kind === "contact") c.contact++;
    counts.set(r.product_id, c);
  }
  const rows = products.filter((p) => counts.has(p.id));
  return (
    <section className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
      <h2 className="text-xl font-bold">📊 إحصائيات دكانك</h2>
      <p className="text-base text-muted-foreground">أرقام مجمّعة لك وحدك — بلا أسماء من شاهد أو حفظ.</p>
      {stats.isLoading && <p className="text-muted-foreground">جارِ التحميل...</p>}
      {!stats.isLoading && rows.length === 0 && <p className="text-muted-foreground">لا إحصائيات بعد — تُسجَّل عند مشاهدة منتجاتك أو حفظها أو الضغط للتواصل.</p>}
      <ul className="space-y-1">
        {rows.map((p) => {
          const c = counts.get(p.id)!;
          return (
            <li key={p.id} className="flex items-center justify-between gap-2 text-base">
              <span className="font-bold">{p.name}</span>
              <span className="text-muted-foreground">👁️ {c.view} · ❤️ {c.save} · 📞 {c.contact}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------- حجوزات الدكان — طرف المالك (103) ---------- */

type BookingRow = {
  id: string;
  product_name: string;
  qty: number;
  unit: string;
  pickup_time: string;
  status: BookingStatus;
  created_at: string;
};

function ShopBookings({ shopId }: { shopId: string }) {
  const qc = useQueryClient();
  const bookings = useQuery({
    queryKey: ["shop-bookings", shopId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("bookings")
        .select("id, product_name, qty, unit, pickup_time, status, created_at")
        .eq("shop_id", shopId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as BookingRow[];
    },
  });
  if (bookings.isError) return null;
  async function setStatus(id: string, status: BookingStatus) {
    const { data, error } = await supabase.from("bookings").update({ status }).eq("id", id).select("id");
    if (error || !data?.length) return void toast.error("تعذّر تحديث الحالة");
    toast.success(`الحجز الآن: ${BOOKING_STATUS_LABEL[status]}`);
    qc.invalidateQueries({ queryKey: ["shop-bookings"] });
  }
  const list = bookings.data ?? [];
  // (120 — v1.5.12): الملغاة مخفية من قائمة العمل النشطة — يبقى
  // عددها سطراً واحداً فلا يظن المالك أن القائمة فارغة منها.
  const active = list.filter((b) => b.status !== "cancelled");
  const cancelledCount = list.length - active.length;
  return (
    <section className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
      <h2 className="text-xl font-bold">📋 حجوزات دكانك</h2>
      <p className="text-base text-muted-foreground">أكّد الحجز في واتساب أولاً ثم حدّث حالته هنا — يراها المشتري في «حجوزاتي».</p>
      {cancelledCount > 0 && (
        <p className="text-base text-muted-foreground">حجوزات ملغاة (مخفية من هذه القائمة): {cancelledCount}</p>
      )}
      {bookings.isLoading && <p className="text-muted-foreground">جارِ التحميل...</p>}
      {!bookings.isLoading && list.length === 0 && <p className="text-muted-foreground">لا حجوزات بعد.</p>}
      <ul className="space-y-2">
        {active.map((b) => (
          <li key={b.id} className="space-y-2 rounded-xl border border-border p-3">
            <p className="text-lg font-bold">{b.qty} {b.unit} {b.product_name} — {b.pickup_time}</p>
            <p className="text-base text-muted-foreground">الحالة: {BOOKING_STATUS_LABEL[b.status]}</p>
            <div className="flex flex-wrap gap-2">
              {b.status === "pending" && (
                <Button size="sm" onClick={() => setStatus(b.id, "confirmed")}>✓ تأكيد</Button>
              )}
              {b.status === "confirmed" && (
                <>
                  <Button size="sm" onClick={() => setStatus(b.id, "picked_up")}>تم الاستلام</Button>
                  <Button size="sm" variant="outline" onClick={() => setStatus(b.id, "no_show")}>لم يحضر</Button>
                </>
              )}
              {/* (F4 — v1.5.13): الإلغاء بحوار تأكيد — نقرة واحدة بلا تأكيد
                  كانت تلغي حجزاً مؤكداً. */}
              {(b.status === "pending" || b.status === "confirmed") && (
                <CancelBookingButton
                  audience="owner"
                  onConfirm={() => setStatus(b.id, "cancelled")}
                  productName={b.product_name}
                  qty={b.qty}
                  unit={b.unit}
                  pickupTime={b.pickup_time}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- قائمة انتظار عودة التوفر — طرف المالك (100) ---------- */

function ShopWaitlist({ shopId, products }: { shopId: string; products: Product[] }) {
  const waitlist = useQuery({
    queryKey: ["shop-waitlist", shopId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("product_waitlist")
        .select("product_id")
        .eq("shop_id", shopId);
      if (error) throw error;
      return (data ?? []) as { product_id: string }[];
    },
  });
  if (waitlist.isError) return null;
  const counts = new Map<string, number>();
  for (const r of waitlist.data ?? []) counts.set(r.product_id, (counts.get(r.product_id) ?? 0) + 1);
  const rows = products.filter((p) => (counts.get(p.id) ?? 0) > 0);
  if (!waitlist.isLoading && rows.length === 0) return null;
  return (
    <section className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
      <h2 className="text-xl font-bold">🔔 قائمة انتظار عودة التوفر</h2>
      <p className="text-base text-muted-foreground">عدد المنتظرين لكل منتج نافد — بلا أسماء ولا هواتف؛ رتّب إعادة طلبك بالأكثر انتظاراً.</p>
      {waitlist.isLoading && <p className="text-muted-foreground">جارِ التحميل...</p>}
      <ul className="space-y-1">
        {rows.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-2 text-base">
            <span className="font-bold">{p.name}</span>
            <span className="text-muted-foreground">ينتظره {counts.get(p.id)} من أهل القرية</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
