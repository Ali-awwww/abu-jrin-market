import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Camera, Eye, EyeOff, ImagePlus, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { MapBox } from "@/components/market/MapBox";
import { PhotoReminder } from "@/components/market/PhotoReminder";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { CATEGORIES, categoryByName, categoryDescription, UNITS, canRenewProduct, deleteProduct, formatSyp, formatUsd, isValidTimeHHMM, markProductRenewed, renewProduct, setProductVisible, withPhotoUrls, type Product, type Shop } from "@/lib/market";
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
  const { user, loading } = useAuth();
  const shop = useQuery({
    queryKey: ["my-shop", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from("shops").select("*").eq("owner_id", user!.id).maybeSingle();
      return (data as Shop | null) ?? null;
    },
  });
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
        <Button size="xl" className="mt-2 w-full" onClick={async () => { const { error } = await supabase.from("shops").delete().eq("id", shop.data!.id); if (error) return void toast.error("تعذر تقديم طلب جديد"); void shop.refetch(); }}>تقديم طلب جديد</Button>
      </main>
      );
  return <Dashboard shop={shop.data} userId={user.id} />;
}

function RegisterShop({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: "", owner_name: "", phone: "", address: "", open_time: "08:00", close_time: "21:00" });
  const [pin, setPin] = useState<[number, number] | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!pin && !f.address.trim()) return void toast.error("حدد الموقع على الخريطة أو اكتب العنوان");
    setBusy(true);
    const { error } = await supabase.from("shops").insert({
      ...f, phone: f.phone.replace(/\D/g, ""), owner_id: userId, lat: pin?.[0] ?? null, lng: pin?.[1] ?? null,
    });
    setBusy(false);
    if (error) return void toast.error("تعذر تسجيل الدكان");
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

type Draft = { id?: string; name: string; category: string; description: string; unit: string; price_syp: string; price_usd: string; stock: string; photo_url: string | null };
const empty: Draft = { name: "", category: "خضار", description: "", unit: "كغ", price_syp: "", price_usd: "", stock: "", photo_url: null };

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
 * جدّد منتجاً (مرة واحدة كل 24 ساعة): يلمس updated_at فيرفع المنتج إلى
  * أعلى قائمة «وصل حديثاً». الحد يُفرض محلياً (localStorage) لكل منتج؛
   * فشل الخادم لا يسجّل تجديداً فتبقى المحاولة متاحة.
    */
export async function renewProductForOwner(p: Product, onDone: () => void): Promise<void> {
    if (!canRenewProduct(p.id)) return void toast.error("جدّدت هذا المنتج اليوم — يمكنك تجديده مجدداً غداً");
    const res = await renewProduct(p);
    if (!res.ok) return void toast.error("تعذّر تجديد المنتج");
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
  async function renew(p: Product) {
        await renewProductForOwner(p, refresh);
  }
  function startEdit(p: Product) {
    setDraft({ id: p.id, name: p.name, category: p.category, description: p.description ?? "", unit: p.unit, price_syp: String(p.price_syp), price_usd: String(p.price_usd), stock: String(p.stock), photo_url: p.photo_url });
  }

  return (
    <main className="space-y-4 px-4 pt-6">
      <h1 className="text-2xl font-extrabold">🏪 {shop.name}</h1>
      <HoursForm shop={shop} userId={userId} />
      {!draft && (
        <Button size="xl" className="w-full" onClick={() => setDraft(empty)}><Plus /> إضافة منتج</Button>
      )}
      {draft && <ProductForm draft={draft} shopId={shop.id} userId={userId} onDone={() => { setDraft(null); refresh(); }} />}
      <ul className="space-y-2">
        {products.data?.map((p) => (
          <li key={p.id} className={`space-y-2 rounded-2xl border border-border bg-card p-3 shadow-soft ${p.visible ? "" : "opacity-60"}`}>
            <div className="flex items-center gap-3">
              {p.photoSrc ? <img src={p.photoSrc} alt="" className="size-16 rounded-xl object-cover" /> : <div className="flex size-16 items-center justify-center rounded-xl bg-secondary text-2xl">🧺</div>}
              <div className="min-w-0 flex-1">
                <p className="text-lg font-bold">{p.name} {!p.visible && <span className="text-sm">(مخفي)</span>}</p>
                {p.description ? <p className="text-sm text-muted-foreground">{p.description}</p> : null}
                <p className="text-base">{formatSyp(p.price_syp)} · {formatUsd(p.price_usd)} / {p.unit}</p>
                <p className="text-sm text-muted-foreground">الكمية: {p.stock}</p>
              </div>
              <Button variant="outline" size="icon" className="size-12" aria-label="جدّد" title="جدّد المنتج — مرة في اليوم، يرفعه إلى أعلى «وصل حديثاً»" disabled={!canRenewProduct(p.id)} onClick={() => renew(p)}>              <Button variant="outline" size="icon" className="size-12" aria-label="تعديل" onClick={() => startEdit(p)}>
                <RefreshCw />
              </Button>
                              <Button variant="outline" size="icon" className="size-12" aria-label="تعديل" onClick={() => startEdit(p)}>
                                <Pencil />
              </Button>
              <Button variant="outline" size="icon" className="size-12" aria-label={p.visible ? "إخفاء" : "إظهار"} onClick={() => toggle(p)}>
                {p.visible ? <Eye /> : <EyeOff />}
              </Button>
              <DeleteProductButton product={p} shopId={shop.id} onDeleted={refresh} />
            </div>
            <PhotoReminder productId={p.id} updatedAt={p.updated_at} hasPhoto={!!p.photo_url} onUpdateNow={() => startEdit(p)} />
          </li>
        ))}
      </ul>
    </main>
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
    const { error } = await supabase
      .from("shops")
      .update({ open_time: open, close_time: close })
      .eq("id", shop.id)
      .eq("owner_id", userId);
    setBusy(false);
    if (error) return void toast.error("تعذر حفظ ساعات العمل");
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
export function validateProductDraft(d: Pick<Draft, "price_syp" | "price_usd" | "stock">): string | null {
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
    };
    const saveRow = (withDescription: boolean) => {
      const { description: _omit, ...rest } = row; const payload = withDescription ? row : rest;
      return d.id
        ? supabase.from("products").update(payload).eq("id", d.id)
        : supabase.from("products").insert({ ...payload, shop_id: shopId });
    };
    let res = await saveRow(true);
    let savedWithoutDescription = false;
    if (res.error && res.error.message.includes("description")) {
      res = await saveRow(false);
      savedWithoutDescription = true;
    }
    setBusy(false);
    if (res.error) return void toast.error("تعذر الحفظ");
    toast.success(savedWithoutDescription ? "تم الحفظ، لكن وصف المنتج يحتاج إضافة عمود description في قاعدة البيانات" : "تم الحفظ");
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
      <label className="block text-lg font-bold">الكمية المتوفرة<input className={fieldCls} inputMode="decimal" value={d.stock} onChange={set("stock")} required /></label>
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
