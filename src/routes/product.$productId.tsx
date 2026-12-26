import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { OfferCard } from "@/components/market/OfferCard";
import { PhotoReminder } from "@/components/market/PhotoReminder";
import { ProductImage } from "@/components/market/ProductImage";
import { useBuyerLocation } from "@/components/market/useLocation";
import { NearestButton } from "@/components/market/NearestButton";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import {
  availablePickupOptions, bookingFreshStockError, bookingLink, bookingQtyError, categoryDescription, fetchOffers, fetchProduct, formatSyp, formatUsd, hasUsdPrice, isExpiringSoon, isProductAvailable, isProductExpired, isShopTemporarilyClosed, MAX_BOOKING_QTY, pickupTimeToMs, recordProductEvent, sameNameOffers, shopDistance,
} from "@/lib/market";
import {
  checkRestocked, insertBookingRowOnServer, isFavoriteProduct, isOnWaitlist, loadBookings, saveBooking, toggleFavoriteProduct, toggleWaitlistProduct,
} from "@/lib/local";

export const Route = createFileRoute("/product/$productId")({
  head: () => ({
    meta: [
      { title: "تفاصيل المنتج — سوق قرية أبو جرين" },
      { name: "description", content: "سعر المنتج بالليرة والدولار، الكمية المتوفرة والدكان الذي يبيعه." },
      { property: "og:title", content: "منتج في سوق قرية أبو جرين" },
      { property: "og:description", content: "السعر والكمية والدكان، واستلام من الدكان." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ProductPage,
});

const REPORT_REASONS = ["سعر خادع", "الصورة ليست للمنتج", "الدكان مغلق نهائياً", "غير ذلك"] as const;

export function ProductPage() {
  const { productId } = Route.useParams();
  const location = useBuyerLocation();
  const pos = location.pos;
  const q = useQuery({ queryKey: ["product", productId], queryFn: () => fetchProduct(productId) });
  const { user } = useAuth();
  const navigate = useNavigate();
  const [fav, setFav] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [qty, setQty] = useState("2");
  // الافتراضي أول خيار متاح فعلاً الآن (كونان 2026-12-21: ليلاً كان
  // «اليوم بعد ساعة» مخفياً من القائمة وباقياً في الحالة الخفية).
  const [pickup, setPickup] = useState<string>(() => availablePickupOptions()[0]!);
  const [reported, setReported] = useState(false);
  const [reportReason, setReportReason] = useState<string>(REPORT_REASONS[0]);
  const [showReport, setShowReport] = useState(false);
  // حارس إرسال البلاغ (كونان): نقرتان كانتا تطلقان إدخالين فيظهر
  // خطأ التكرار فوق نجاح الأول.
  const [reportBusy, setReportBusy] = useState(false);
  const reportBusyRef = useRef(false);
  // حالة البلاغ لا تنتقل بين منتجين (كونان): التنقل عبر مقارنة
  // الأسعار يعيد استعمال المكوّن فيبقى «وصل بلاغك» على الثاني.
  useEffect(() => {
    setReported(false);
    setShowReport(false);
    setReportReason(REPORT_REASONS[0]);
    setQty("2");
    setPickup(availablePickupOptions()[0]!);
  }, [productId]);

  const o = q.data;
  // مشاهدة المنتج (111): مرة واحدة لكل منتج في الجلسة.
  useEffect(() => {
    if (!o) return;
    try {
      const key = `abu-jrin-viewed-${o.id}`;
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, "1");
        void recordProductEvent(o.id, o.shop_id, "view");
      }
    } catch {
      // تجاهل.
    }
    setFav(isFavoriteProduct(o.id));
    setWaiting(isOnWaitlist(o.id));
    checkRestocked(o);
  }, [o]);

  if (q.isLoading) return <p className="p-6 text-center text-xl text-muted-foreground">جارِ التحميل...</p>;
  // fetchProduct ترمي عند فشل الشبكة/الخادم ولا ترجع null إلا لمنتج غير
  // موجود فعلاً: فشل الجلب ليس حذفاً، ورسالته صادقة لا تلوم اتصال
  // المستخدم وحده. إن بقيت بيانات سابقة (o) تُعرض كما هي رغم فشل تحديثها.
  if (q.isError && !o) {
    return (
      <div className="space-y-4 p-6 text-center">
        <p className="text-xl text-destructive">تعذّر تحميل المنتج — قد يكون انقطاعاً مؤقتاً في الاتصال أو عطلاً في الخادم، وليس حذفاً للمنتج.</p>
        <Button size="xl" disabled={q.isFetching} onClick={() => void q.refetch()}>حاول مجدداً</Button>
      </div>
    );
  }
  if (!o) return <p className="p-6 text-center text-xl text-muted-foreground">المنتج غير موجود</p>;
  const isOwner = !!user && o.shop.owner_id === user.id;
  const tempClosed = isShopTemporarilyClosed(o.shop);
  // (79): النافد = مبدّل التوفر مغلق أو الكمية صفر — يُخفى قسم الحجز
  // وتظهر قائمة الانتظار، وزرا واتساب/الاتصال مخفيان أصلاً من OfferCard.
  const out = !isProductAvailable(o);
  const expired = isProductExpired(o);

  async function toggleWaitlist() {
    if (!user) {
      toast.error("سجّل الدخول أولاً ليصلك التنبيه عند عودة التوفر");
      return;
    }
    const p = o;
    if (!p) return;
    // قائمة الانتظار لمنتج نافد فقط (D3): منتج متوفر لا يُنتظَر —
    // الفحص عند الانضمام فقط، فإلغاء انتظار قديم يبقى مسموحاً.
    // (79): المتوفر = المبدّل مفتوح والكمية > 0 معاً.
    if (!isOnWaitlist(p.id) && isProductAvailable(p)) {
      toast.error("المنتج متوفر حالياً — يمكنك حجزه مباشرة من هذه الصفحة");
      return;
    }
    const on = toggleWaitlistProduct(p.id);
    setWaiting(on);
    if (on) {
      // قائمة الانتظار (100): صف خادم يراه المالك (العدد) + إشارة محلية
      // للتنبيه عند عودة التوفر. بلا أرقام هواتف ولا أسماء للمشترين الآخرين.
      const { error } = await supabase
        .from("product_waitlist")
        .insert({ product_id: p.id, shop_id: p.shop_id, buyer_id: user.id });
      if (error) {
        // الجدول غير مطبَّق حياً بعد: تبقى الإشارة المحلية وتعمل على هذا الجهاز.
        console.warn("تعذّر تسجيل الانتظار على الخادم:", error.message);
      }
      toast.success("سننبّهك هنا عند عودة التوفر");
    } else {
      await supabase.from("product_waitlist").delete().eq("product_id", p.id).eq("buyer_id", user.id);
      toast.success("أُلغي التنبيه");
    }
  }

  async function sendReport() {
    if (reportBusyRef.current) return;
    if (!user) {
      toast.error("البلاغ من حساب مسجّل فقط — سجّل الدخول أولاً");
      return;
    }
    const p = o;
    if (!p) return;
    reportBusyRef.current = true;
    setReportBusy(true);
    try {
      const { error } = await supabase.from("market_reports").insert({
        product_id: p.id,
        shop_id: p.shop_id,
        reporter_id: user.id,
        reason: reportReason,
      });
      if (error) {
        toast.error("تعذّر إرسال البلاغ — حاول مجدداً");
        return;
      }
      setReported(true);
      setShowReport(false);
      toast.success("وصل بلاغك إلى الإدارة — قيد المراجعة");
    } finally {
      reportBusyRef.current = false;
      setReportBusy(false);
    }
  }

  async function book() {
    if (tempClosed || out) return;
    const p = o;
    if (!p) return;
    // كمية > 0 وبحد المخزون (D3) — قبل أي حفظ أو فتح واتساب.
    const n = Number(qty);
    const qtyErr = bookingQtyError(n, p.stock, p.unit);
    if (qtyErr) {
      toast.error(qtyErr);
      return;
    }
    // (119 — v1.5.12): مخزون طازج لحظة الحجز — نعيد قراءة المنتج
    // قبل الحفظ؛ فشل القراءة (بلا اتصال) يُبقي الفحص المخزّن أعلاه
    // ويُحفظ الحجز محلياً كالمعتاد، أما المنتج النافد طازجاً أو
    // المُزال فيُرفض برسالة عربية قبل أي حفظ أو واتساب.
    let fresh: Awaited<ReturnType<typeof fetchProduct>> | undefined;
    try {
      fresh = await fetchProduct(p.id);
    } catch {
      fresh = undefined;
    }
    const freshErr = bookingFreshStockError(fresh, n, p.unit);
    if (freshErr) {
      toast.error(freshErr);
      return;
    }
    // تحقق عند الحجز: التسمية المختارة ما زالت متاحة (قد يعبر
    // الوقت منتصف الليل والصفحة مفتوحة) وإلا أول متاح.
    const pickupLabel = availablePickupOptions().includes(pickup) ? pickup : availablePickupOptions()[0]!;
    // الطابع الزمني الحقيقي للاستلام يُحفظ مع التسمية العربية (D1).
    const pickupAt = pickupTimeToMs(pickupLabel);
    const local = saveBooking({
      productId: p.id,
      productName: p.name,
      shopId: p.shop_id,
      shopName: p.shop.name,
      qty: n,
      unit: p.unit,
      pickupTime: pickupLabel,
      pickupAt: pickupAt ?? null,
      status: "pending",
    });
    // تسجيل الحجز على الخادم (103) ليراه المالك في «دكاني»؛
    // فشله لا يمنع رسالة واتساب — الحجز المحلي محفوظ، وتُعاد
    // محاولة إدخاله عند فتح «حجوزاتي» (S2) بمفتاح عدم التكرار
    // client_key فلا يتكرر الصف إن كان الإدخال الأول نجح فعلاً.
    // (S2 — عيب صامت من v1.5.9: إدخال الضيف كان يستخدم .select("id")
    // وسياسة القراءة لا تغطي صفوف الضيوف، فـ RETURNING يُسقط الإدخال
    // كله بخرق RLS ولا يُنشأ الصف أبداً — والخطأ كان يُتجاهل بصمت.
    // الضيف يُدخل الآن بلا select ويُعلَّم synced؛ المسجَّل يحتفظ
    // بـ select ليُختم serverId. — انظر insertBookingRowOnServer.)
    void (async () => {
      const mark = (patch: Partial<typeof local>) => {
        const all = loadBookings().map((x) => (x.id === local.id ? { ...x, ...patch } : x));
        try {
          localStorage.setItem("abu-jrin-bookings", JSON.stringify(all));
        } catch {
          // تجاهل.
        }
      };
      const outcome = await insertBookingRowOnServer(local, user?.id ?? null);
      if (!outcome) return;
      mark("serverId" in outcome ? { serverId: outcome.serverId } : { serverSynced: true });
    })();
    window.open(bookingLink(p.shop.phone, p.name, p.unit, n, pickupLabel), "_blank", "noopener");
    toast.success("تم حفظ الحجز في «حجوزاتي» — أرسل رسالة واتساب ليؤكده صاحب الدكان");
  }

  return (
    <main className="space-y-4 px-4 pt-4">
      <ProductImage key={o.id} src={o.photoSrc} photoPath={o.photo_url} alt={o.name} className="h-56 w-full rounded-2xl object-cover" />
      <p className="text-base text-muted-foreground">القسم: {o.category}</p>
      {categoryDescription(o.category) ? <p className="text-base text-muted-foreground">{categoryDescription(o.category)}</p> : null}
      {o.description ? <p className="text-lg">{o.description}</p> : null}
      <div className="flex flex-wrap gap-2">
        {o.condition === "used" && <span className="rounded-full bg-secondary px-3 py-1 text-sm font-bold">مستعمل</span>}
        {o.condition === "new" && <span className="rounded-full bg-secondary px-3 py-1 text-sm font-bold">جديد</span>}
        {o.expiry_date && (
          <span className={`rounded-full px-3 py-1 text-sm font-bold ${isExpiringSoon(o) ? "bg-accent text-accent-foreground" : "bg-secondary"}`}>
            {isExpiringSoon(o) ? "⏳ قارب على الانتهاء" : `ينتهي في ${o.expiry_date}`}
          </span>
        )}
        {expired && <span className="rounded-full bg-destructive px-3 py-1 text-sm font-bold text-destructive-foreground">منتهٍ — لا يُعرض للبيع</span>}
      </div>
      {o.old_price_syp != null && o.old_price_syp > o.price_syp && (
        <p className="text-lg text-muted-foreground">
          السعر قبل الخصم: <span className="line-through">{formatSyp(o.old_price_syp)}</span> · الآن {formatSyp(o.price_syp)} / {o.unit}
        </p>
      )}
      {/* (183 — v1.5.13): الدولار مخفي حين يكون أقل من سنت؛ وكل سعر وحدة
          nowrap مستقلة (السطر يلتف بين الوحدات فقط)، والوحدة تبقى
          ملتصقة بالسعر الظاهر، بلا «/» معلّقة ولا «$0.00». */}
      <p className="text-lg font-extrabold text-primary">
        {o.old_price_syp != null && o.old_price_syp > o.price_syp && (
          <span className="me-2 whitespace-nowrap text-base font-normal text-muted-foreground line-through">{formatSyp(o.old_price_syp)}</span>
        )}{" "}
        {hasUsdPrice(o.price_usd) ? (
          <>
            <span className="whitespace-nowrap">{formatSyp(o.price_syp)} / {o.unit}</span>{" "}
            <span className="whitespace-nowrap">· {formatUsd(o.price_usd)} / {o.unit}</span>
          </>
        ) : (
          <span className="whitespace-nowrap">{formatSyp(o.price_syp)} / {o.unit}</span>
        )}
      </p>
      {isOwner && (
        <PhotoReminder key={o.id} productId={o.id} updatedAt={o.updated_at} hasPhoto={!!o.photo_url} onUpdateNow={() => navigate({ to: "/my-shop" })} />
      )}
      <NearestButton location={location} />
      <OfferCard key={o.id} offer={o} distance={shopDistance(o.shop, pos)} />

      {/* الحجز للاستلام (81): كمية + وقت استلام، ثم رسالة واتساب جاهزة. */}
      {!tempClosed && !out && !expired && (
        <section className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-soft">
          <h2 className="text-xl font-bold">🛒 احجز للاستلام</h2>
          <p className="text-base text-muted-foreground">احجز الكمية ووقت الاستلام، وأرسلها واتساب لصاحب الدكان ليؤكدها. الدفع نقداً عند الاستلام فقط.</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-lg font-bold">الكمية
              <input className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-3 text-lg" inputMode="decimal" max={MAX_BOOKING_QTY} value={qty} onChange={(e) => setQty(e.target.value)} />
            </label>
            <label className="text-lg font-bold">وقت الاستلام
              <select className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-3 text-lg" value={pickup} onChange={(e) => setPickup(e.target.value)}>
                {availablePickupOptions().map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
          </div>
          <Button size="xl" className="w-full" onClick={book}>احجز عبر واتساب</Button>
        </section>
      )}
      {tempClosed && (
        <p className="rounded-2xl border border-border bg-card p-4 text-center text-lg font-bold">الدكان مغلق مؤقتاً — الحجز متوقف حتى يعود</p>
      )}

      {/* قائمة انتظار عودة التوفر (100) على المنتج النافد. */}
      {out && !expired && (
        <section className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
          <h2 className="text-xl font-bold">نفدت الكمية</h2>
          <p className="text-base text-muted-foreground">اطلب تنبيهاً هادئاً داخل التطبيق عند عودة التوفر — تنبيه واحد فقط ثم يُرفع اسمك من القائمة.</p>
          <Button size="xl" variant={waiting ? "outline" : "default"} className="w-full" onClick={toggleWaitlist}>
            {waiting ? "✓ سأنبّهك عند عودة التوفر (اضغط للإلغاء)" : "🔔 نبّهني عند عودة التوفر"}
          </Button>
        </section>
      )}

      <button
        type="button"
        onClick={() => {
          const on = toggleFavoriteProduct(o.id);
          setFav(on);
          if (on) void recordProductEvent(o.id, o.shop_id, "save");
        }}
        aria-pressed={fav}
        className="w-full rounded-2xl border border-border bg-card py-3 text-center text-lg font-bold"
      >
        {fav ? "❤️ محفوظ في مفضلتي" : "🤍 احفظ هذا المنتج في مفضلتي"}
      </button>

      <PriceComparison name={o.name} unit={o.unit} currentId={o.id} />
      <Link to="/search" search={{ q: o.name, cat: undefined }} className="block rounded-2xl border-2 border-primary bg-card py-3 text-center text-lg font-bold text-primary">
        قارن سعر {o.name} في كل الدكاكين
      </Link>

      {/* البلاغ (91): من حساب مسجّل فقط، فئات ثابتة، بلا إخفاء تلقائي. */}
      {!reported && !showReport && (
        <button type="button" onClick={() => setShowReport(true)} className="w-full py-2 text-center text-base text-muted-foreground">
          ⚠️ أبلغ عن مشكلة في هذا المنتج
        </button>
      )}
      {showReport && (
        <section className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-soft">
          <h2 className="text-xl font-bold">أبلغ عن مشكلة</h2>
          <p className="text-base text-muted-foreground">يصل البلاغ إلى إدارة السوق الخاصة فقط — بلا كشف هويتك علناً، ولا يُخفى المنتج تلقائياً.</p>
          <select className="w-full rounded-xl border border-input bg-background px-3 py-3 text-lg" value={reportReason} onChange={(e) => setReportReason(e.target.value)}>
            {REPORT_REASONS.map((r) => <option key={r}>{r}</option>)}
          </select>
          <Button size="xl" className="w-full" disabled={reportBusy} onClick={sendReport}>{reportBusy ? "جارٍ الإرسال..." : "إرسال البلاغ"}</Button>
          <Button size="xl" variant="outline" className="w-full" disabled={reportBusy} onClick={() => setShowReport(false)}>إلغاء</Button>
          {!user && (
            <p className="text-center text-base text-muted-foreground">
              البلاغ من حساب مسجّل فقط — <Link to="/account" className="font-bold text-primary">سجّل الدخول</Link>
            </p>
          )}
        </section>
      )}
      {reported && <p className="text-center text-base text-muted-foreground">✓ وصل بلاغك إلى الإدارة — قيد المراجعة</p>}
    </main>
  );
}

/**
 * جدول مقارنة سعر المنتج نفسه عبر الدكاكين داخل صفحة المنتج:
 * نفس استعلام البحث بالاسم مع فلترة مطابقة الاسم حرفياً، الأرخص أولاً،
 * والمنتج الحالي نفسه مستثنًى. عميل فقط، بلا تهجير.
 * لا شيء يُعرض عند الخطأ أو عند عدم وجود دكان آخر يبيع الاسم نفسه.
 * متابعة v1.5.8 رقم 1: تُصفّى المنتجات النافدة (79: isProductAvailable —
 * المبدّل + الكمية) — منتج نافد لا يظهر «الأرخص» في المقارنة.
 */
export function PriceComparison({ name, unit, currentId }: { name: string; unit: string; currentId: string }) {
  const q = useQuery({ queryKey: ["compare", name], queryFn: () => fetchOffers({ q: name }) });
  if (q.isLoading) return <p className="text-base text-muted-foreground">جارِ تحميل المقارنة...</p>;
  if (q.isError || !q.data) return null;
  // المغلق مؤقتاً لا يتصدّر المقارنة كخيار قابل للشراء (كونان 2026-12-21).
  const rows = sameNameOffers(q.data, name, unit).filter((o) => o.id !== currentId && isProductAvailable(o) && !isShopTemporarilyClosed(o.shop));
  if (!rows.length) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-soft">
      <h2 className="mb-3 text-xl font-bold">💰 قارن سعر {name} في كل الدكاكين</h2>
      <ul className="space-y-2">
        {rows.map((o) => (
          <li key={o.id}>
            <Link to="/product/$productId" params={{ productId: o.id }} className="flex items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
              <span className="text-lg font-bold">🏪 {o.shop.name}</span>
              <span className="text-lg font-extrabold text-primary">{formatSyp(o.price_syp)} / {o.unit}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
