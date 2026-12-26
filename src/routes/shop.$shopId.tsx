import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Phone, MessageCircle, Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MapBox } from "@/components/market/MapBox";
import { OpenBadge } from "@/components/market/OpenBadge";
import { DemoBadge } from "@/components/market/DemoBadge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { directionsLink, fetchShop, fetchShopProducts, formatSyp, formatUsd, hasUsdPrice, hoursLabel, intlPhone, isProductAvailable, isShopTemporarilyClosed } from "@/lib/market";
import { isFavoriteShop, isFollowingShop, toggleFavoriteShop, toggleFollowShop, toggleOpenAlert, wantsOpenAlert } from "@/lib/local";

const REPORT_REASONS = ["سعر خادع", "الصورة ليست للمنتج", "الدكان مغلق نهائياً", "غير ذلك"] as const;

export const Route = createFileRoute("/shop/$shopId")({
  head: () => ({
    meta: [
      { title: "تفاصيل الدكان — سوق قرية أبو جرين" },
      { name: "description", content: "منتجات الدكان وأسعارها بالليرة والدولار، الهاتف، أوقات الدوام والموقع." },
      { property: "og:title", content: "دكان في سوق قرية أبو جرين" },
      { property: "og:description", content: "منتجات وأسعار الدكان والاستلام من الدكان." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ShopPage,
});

export function ShopPage() {
  const { shopId } = Route.useParams();
  const shop = useQuery({ queryKey: ["shop", shopId], queryFn: () => fetchShop(shopId) });
  const products = useQuery({ queryKey: ["shop-products", shopId], queryFn: () => fetchShopProducts(shopId) });
  const { user } = useAuth();
  const [following, setFollowing] = useState(() => isFollowingShop(shopId));
  const [favShop, setFavShop] = useState(() => isFavoriteShop(shopId));
  const [openAlert, setOpenAlert] = useState(() => wantsOpenAlert(shopId));
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState<string>(REPORT_REASONS[0]);
  const [reported, setReported] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const reportBusyRef = useRef(false);
  // حالة الدكان لا تنتقل لدكان آخر عند إعادة استعمال المكوّن.
  useEffect(() => {
    setFollowing(isFollowingShop(shopId));
    setFavShop(isFavoriteShop(shopId));
    setOpenAlert(wantsOpenAlert(shopId));
    setShowReport(false);
    setReportReason(REPORT_REASONS[0]);
    setReported(false);
  }, [shopId]);
  const s = shop.data;
  if (shop.isLoading) return <p className="p-6 text-center text-xl text-muted-foreground">جارِ التحميل...</p>;
  // fetchShop ترمي عند فشل الشبكة/الخادم ولا ترجع null إلا لدكان غير
  // موجود فعلاً: فشل الجلب ليس غياباً، ورسالته صادقة لا تلوم اتصال
  // المستخدم وحده. إن بقيت بيانات سابقة (s) تُعرض كما هي رغم فشل تحديثها.
  if (shop.isError && !s) {
    return (
      <div className="space-y-4 p-6 text-center">
        <p className="text-xl text-destructive">تعذّر تحميل الدكان — قد يكون انقطاعاً مؤقتاً في الاتصال أو عطلاً في الخادم، وليس غياباً للدكان.</p>
        <Button size="xl" disabled={shop.isFetching} onClick={() => void shop.refetch()}>حاول مجدداً</Button>
      </div>
    );
  }
  if (!s) return <p className="p-6 text-center text-xl text-muted-foreground">الدكان غير موجود</p>;
  const tempClosed = isShopTemporarilyClosed(s);

  async function sendShopReport() {
    if (reportBusyRef.current) return;
    if (!user) {
      toast.error("البلاغ من حساب مسجّل فقط — سجّل الدخول أولاً");
      return;
    }
    reportBusyRef.current = true;
    setReportBusy(true);
    try {
      const { error } = await supabase.from("market_reports").insert({
        product_id: null,
        shop_id: s!.id,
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

  return (
    <main className="space-y-4 px-4 pt-4">
      {s.announcement && (
        <p className="rounded-2xl border border-accent bg-card p-4 text-center text-lg font-bold">📢 {s.announcement}</p>
      )}
      <section className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
        <h1 className="text-2xl font-extrabold">🏪 {s.name} <DemoBadge show={s.is_demo} /></h1>
        <p className="text-lg">👤 {s.owner_name}</p>
        <p className="text-lg text-muted-foreground">📍 {s.address}</p>
        {!tempClosed && <p className="text-lg" dir="ltr" style={{ textAlign: "right" }}>📞 {s.phone}</p>}
        <p className="text-lg">🕒 الدوام: <span dir="ltr">{hoursLabel(s)}</span></p>
        <OpenBadge shop={s} />
        {tempClosed ? (
          <div className="space-y-2 pt-2">
            <p className="rounded-xl bg-muted p-3 text-center text-base font-bold">الحجز والتواصل متوقفان مؤقتاً حتى يعود الدكان</p>
            <Button
              size="xl"
              variant={openAlert ? "outline" : "default"}
              className="w-full"
              onClick={() => setOpenAlert(toggleOpenAlert(s.id))}
            >
              {openAlert ? "✓ سننبّهك هنا عندما يفتح (اضغط للإلغاء)" : "🔔 نبّهني عندما يفتح"}
            </Button>
            <p className="text-center text-sm text-muted-foreground">تنبيه هادئ داخل التطبيق فقط عند فتحه — بلا إشعارات دفع.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 pt-2">
            <Button asChild size="xl"><a href={`tel:+${intlPhone(s.phone)}`}><Phone /> اتصل بالدكان</a></Button>
            <Button asChild size="xl" variant="whatsapp">
              <a href={`https://wa.me/${intlPhone(s.phone)}`} target="_blank" rel="noopener"><MessageCircle /> واتساب</a>
            </Button>
          </div>
        )}
        <a href={directionsLink(s)} target="_blank" rel="noopener" className="flex items-center justify-center gap-1 text-lg font-bold text-primary">
          <Navigation className="size-5" /> الاتجاهات إلى الدكان
        </a>
        <div className="grid grid-cols-2 gap-2 pt-2">
          <Button
            size="xl"
            variant={following ? "outline" : "secondary"}
            onClick={() => {
              const on = toggleFollowShop(s.id);
              setFollowing(on);
              toast.success(on ? "ستصلك تنبيهات هادئة عند منتجاته الجديدة" : "ألغيت متابعة الدكان");
            }}
          >
            {following ? "✓ تتابعه" : "＋ تابِع هذا الدكان"}
          </Button>
          <Button
            size="xl"
            variant="outline"
            onClick={() => {
              const on = toggleFavoriteShop(s.id);
              setFavShop(on);
            }}
          >
            {favShop ? "❤️ محفوظ" : "🤍 احفظ الدكان"}
          </Button>
        </div>
      </section>
      <MapBox shops={[s]} height={200} />
      <h2 className="text-xl font-bold">المنتجات</h2>
      {/* فشل جلب المنتجات وحده لا يُعرض قائمة فارغة صامتة كأن الدكان بلا
          منتجات: رسالة تحميل أثناء الجلب، ورسالة خطأ صريحة مع إعادة
          محاولة عند الفشل. «لا توجد منتجات بعد» لقائمة فارغة فعلاً فقط.
          إن بقيت منتجات سابقة تُعرض كما هي رغم فشل تحديثها. */}
      {products.isLoading && <p className="text-center text-muted-foreground">جارِ تحميل المنتجات...</p>}
      {products.isError && !products.data && (
        <div className="space-y-2 text-center">
          <p className="text-destructive">تعذّر تحميل منتجات الدكان — قد يكون انقطاعاً مؤقتاً في الاتصال أو عطلاً في الخادم، وليس غياباً للمنتجات.</p>
          <Button size="xl" disabled={products.isFetching} onClick={() => void products.refetch()}>حاول مجدداً</Button>
        </div>
      )}
      <ul className="space-y-2">
        {(products.data ?? []).map((p) => (
          <li key={p.id}>
            <Link to="/product/$productId" params={{ productId: p.id }} className="flex gap-3 rounded-2xl border border-border bg-card p-3 shadow-soft">
              {p.photoSrc ? <img src={p.photoSrc} alt={p.name} className="size-16 rounded-xl object-cover" /> : <div className="flex size-16 items-center justify-center rounded-xl bg-secondary text-3xl">🧺</div>}
              <div className="flex-1">
                <p className="text-lg font-bold">{p.name} <DemoBadge show={s.is_demo} /></p>
                <p className="text-lg font-extrabold text-primary">
                  {p.old_price_syp != null && p.old_price_syp > p.price_syp && (
                    <span className="me-2 whitespace-nowrap text-sm font-normal text-muted-foreground line-through">{formatSyp(p.old_price_syp)}</span>
                  )}{" "}
                  {/* (183 — v1.5.13): الدولار مخفي حين يكون أقل من سنت؛ وكل
                      سعر وحدة nowrap مستقلة، والوحدة تبقى ملتصقة بالسعر
                      الظاهر، بلا «/» معلّقة ولا «$0.00». */}
                  {hasUsdPrice(p.price_usd) ? (
                    <>
                      <span className="whitespace-nowrap">{formatSyp(p.price_syp)}</span>{" "}
                      <span className="whitespace-nowrap">· <span className="text-muted-foreground">{formatUsd(p.price_usd)}</span> / {p.unit}</span>
                    </>
                  ) : (
                    <span className="whitespace-nowrap">{formatSyp(p.price_syp)} / {p.unit}</span>
                  )}
                </p>
                <p className={!isProductAvailable(p) ? "text-destructive" : "text-muted-foreground"}>{!isProductAvailable(p) ? "نفدت الكمية" : `متوفر: ${p.stock} ${p.unit}`}</p>
              </div>
            </Link>
          </li>
        ))}
        {products.data?.length === 0 && <p className="text-center text-muted-foreground">لا توجد منتجات بعد</p>}
      </ul>
      <p className="text-center text-sm text-muted-foreground">استلام من الدكان فقط · الدفع نقداً عند الاستلام</p>
      {!reported && !showReport && (
        <button type="button" onClick={() => setShowReport(true)} className="w-full py-2 text-center text-base text-muted-foreground">
          ⚠️ أبلغ عن مشكلة في هذا الدكان
        </button>
      )}
      {showReport && (
        <section className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-soft">
          <h2 className="text-xl font-bold">أبلغ عن مشكلة</h2>
          <p className="text-base text-muted-foreground">يصل البلاغ إلى إدارة السوق الخاصة فقط — بلا كشف هويتك علناً.</p>
          <select className="w-full rounded-xl border border-input bg-background px-3 py-3 text-lg" value={reportReason} onChange={(e) => setReportReason(e.target.value)}>
            {REPORT_REASONS.map((r) => <option key={r}>{r}</option>)}
          </select>
          <Button size="xl" className="w-full" disabled={reportBusy} onClick={sendShopReport}>{reportBusy ? "جارٍ الإرسال..." : "إرسال البلاغ"}</Button>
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
