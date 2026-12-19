import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { LogIn } from "lucide-react";
import { SearchBar } from "@/components/market/SearchBar";
import { MapBox } from "@/components/market/MapBox";
import { DemoBadge } from "@/components/market/DemoBadge";
import { OpenBadge } from "@/components/market/OpenBadge";
import { ProductImage } from "@/components/market/ProductImage";
import { useBuyerLocation } from "@/components/market/useLocation";
import { NearestButton } from "@/components/market/NearestButton";
import { useComfortableView } from "@/components/market/useComfortableView";
import { useAuth } from "@/lib/auth";
import {
  CATEGORIES, cacheAgeLabel, cheapestToday, fetchOffers, fetchShops, formatDistance, formatSyp, formatUsd, hasUsdPrice, inviteNeighbourLink, isShopOpen, isShopTemporarilyClosed, loadOffersCache, loadShopsCache, newestOffers, shopDistance, type Offer,
} from "@/lib/market";
import { checkFollowedShopNewProducts, checkReopenedShops, loadFavorites } from "@/lib/local";


export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "سوق قرية أبو جرين — أرخص الأسعار في دكاكين القرية" },
      { name: "description", content: "ابحث عن أي منتج وقارن أسعار دكاكين أبو جرين قرب السفيرة في محافظة حلب بالليرة والدولار، ثم احجز عبر واتساب واستلم بنفسك." },
      { property: "og:title", content: "سوق قرية أبو جرين" },
      { property: "og:description", content: "قارن أسعار دكاكين القرية واحجز للاستلام من الدكان." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Home,
});


/** بطاقة منتج صغيرة أفقية — تُستخدم في «الأرخص اليوم» و«وصل حديثاً». */
function OfferMiniCard({ o }: { o: Offer }) {
  return (
    <Link
      to="/product/$productId"
      params={{ productId: o.id }}
      className="w-40 shrink-0 rounded-2xl border-2 border-accent bg-card p-3 shadow-soft"
    >
      <ProductImage src={(o as Offer & { photoSrc?: string | null }).photoSrc} photoPath={o.photo_url} alt={o.name} className="h-24 w-full rounded-xl object-cover" />
      <p className="text-xl font-bold">{o.name}</p>
      {/* (181/183 — v1.5.13): كل سعر وحدة nowrap مستقلة؛ وبلا دولار تُلحَق
          الوحدة بالليرة فلا تضيع، وبلا فاصل معلّق. */}
      <p className="text-lg font-extrabold text-primary">
        {o.old_price_syp != null && o.old_price_syp > o.price_syp && (
          <span className="me-2 whitespace-nowrap text-sm font-normal text-muted-foreground line-through">{formatSyp(o.old_price_syp)}</span>
        )}{" "}
        <span className="whitespace-nowrap">{formatSyp(o.price_syp)}</span>
        {!hasUsdPrice(o.price_usd) && <span className="whitespace-nowrap text-base font-semibold text-muted-foreground"> / {o.unit}</span>}
      </p>
      {/* (183 — v1.5.13): سطر الدولار مخفي كله حين يكون أقل من سنت واحد. */}
      {hasUsdPrice(o.price_usd) && (
        <p className="whitespace-nowrap text-base text-muted-foreground">{formatUsd(o.price_usd)} / {o.unit}</p>
      )}
      <p className="mt-1 text-sm font-medium">🏪 {o.shop.name}</p>
      <DemoBadge show={o.shop.is_demo} />
    </Link>
  );
}


export function Home() {
  const { user } = useAuth();
  const location = useBuyerLocation();
  const pos = location.pos;
  const comfortable = useComfortableView();
  const offers = useQuery({ queryKey: ["offers", "all"], queryFn: () => fetchOffers({}) });
  const shops = useQuery({ queryKey: ["shops"], queryFn: fetchShops });
  // النسخة المحفوظة دون اتصال (92): عند فشل الجلب تُعرض آخر نسخة
  // محفوظة (قراءة فقط) مع شارة قِدَمها — لا تُعرض أبداً كأنها حديثة.
  const [cachedOffers, setCachedOffers] = useState(() => loadOffersCache());
  const [cachedShops, setCachedShops] = useState(() => loadShopsCache());
  const offlineOffers = offers.isError && !offers.data && cachedOffers;
  const offlineShops = shops.isError && !shops.data && cachedShops;
  const shownOffers = offers.data ?? (offlineOffers ? cachedOffers!.offers : []);
  const shownShops = shops.data ?? (offlineShops ? cachedShops!.shops : []);
  const sortedShops = [...shownShops].sort(
    (a, b) => (shopDistance(a, pos) ?? 999) - (shopDistance(b, pos) ?? 999),
  );
  const cheapest = cheapestToday(shownOffers);
  const newest = newestOffers(shownOffers);
  const favCount = loadFavorites().products.length + loadFavorites().shops.length;

  // تنبيهات هادئة عند فتح التطبيق: منتج جديد في دكان يُتابعه (99)
  // ودكان عاد مفتوحاً بعد إغلاق مؤقت (114 مدمجة مع 101 — إشارة محلية).
  useEffect(() => {
    if (offers.data) {
      checkFollowedShopNewProducts(offers.data);
      setCachedOffers(loadOffersCache());
    }
  }, [offers.data]);
  useEffect(() => {
    if (shops.data) {
      checkReopenedShops(shops.data);
      setCachedShops(loadShopsCache());
    }
  }, [shops.data]);



  return (
    <main className="space-y-6 px-4 pt-4">
      <header className="flex items-center justify-between gap-3 rounded-2xl bg-hero p-4 text-primary-foreground shadow-soft">
        <div>
          <h1 className="text-2xl font-extrabold">سوق قرية أبو جرين</h1>
          <p className="text-base opacity-90">أسعار دكاكين القرية · استلام من الدكان</p>
          <p className="text-base opacity-90">📍 قرية أبو جرين قرب السفيرة في محافظة حلب</p>
        </div>
        {!user && (
          <Link to="/account" className="flex shrink-0 items-center gap-1 rounded-xl bg-card px-4 py-3 text-lg font-bold text-primary">
            <LogIn className="size-5" /> دخول
          </Link>
        )}
      </header>


      {(offlineOffers || offlineShops) && (
        <p className="rounded-2xl border border-accent bg-card p-3 text-center text-lg font-bold">
          📶 نسخة محفوظة — قد تكون قديمة ({offlineOffers ? cacheAgeLabel(cachedOffers!.at) : cacheAgeLabel(cachedShops!.at)}) — تحقق من الاتصال قبل الحجز
        </p>
      )}

      <SearchBar />

      {comfortable && (
        <section className="rounded-2xl border border-border bg-card p-4 text-center shadow-soft">
          <Link to="/favorites" className="text-xl font-bold text-primary">❤️ مفضلتي {favCount > 0 ? `(${favCount})` : ""}</Link>
          <p className="mt-1 text-base text-muted-foreground">منتجاتك ودكاكينك المحفوظة للرجوع إليها بسرعة.</p>
          <Link to="/search" search={{ q: undefined, cat: undefined }} className="mt-3 inline-flex rounded-xl bg-primary px-5 py-3 text-lg font-bold text-primary-foreground">كل الأقسام والبحث</Link>
        </section>
      )}

      {!comfortable && (
        <section>
          <h2 className="mb-3 text-xl font-bold">الأقسام</h2>
          <div className="grid grid-cols-2 gap-2">
            {CATEGORIES.map((c) => (
              <Link
                key={c.name}
                to="/search"
                search={{ q: undefined, cat: c.name }}
                title={c.description}
                className="flex flex-col items-center gap-1 rounded-2xl border border-border bg-card px-2 py-3 text-center text-base font-bold leading-tight shadow-soft active:scale-95"
              >
                <span className="text-3xl">{c.icon}</span>
                <span>{c.name}</span>
                <span className="text-sm font-normal text-muted-foreground">{c.description}</span>
              </Link>
            ))}
          </div>
        </section>
      )}


      {!comfortable && (
        <section>
          <h2 className="mb-3 text-xl font-bold">💰 الأرخص اليوم</h2>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {cheapest.map((o) => (
              <OfferMiniCard key={o.id} o={o} />
            ))}
            {offers.isLoading && <p className="text-muted-foreground">جارِ التحميل...</p>}
            {offers.isError && !offlineOffers && <p className="text-destructive">تعذّر تحميل المنتجات — تحقق من الاتصال وحاول مجدداً</p>}
            {!offers.isLoading && !offers.isError && cheapest.length === 0 && (
              <p className="text-muted-foreground">لا توجد منتجات بعد</p>
            )}
          </div>
        </section>
      )}


      {/* (كونان — v1.5.24): «وصل حديثاً» من shownOffers كالأرخص تماماً،
          فيظهر من النسخة المحفوظة دون اتصال تحت شارة القِدَم نفسها بدل
          أن يختفي وحده عند فشل الجلب؛ وبلا كاش تكون القائمة فارغة فيختفي. */}
      {!comfortable && newest.length > 0 && (
        <section>
          <h2 className="mb-3 text-xl font-bold">🆕 وصل حديثاً</h2>
          <p className="mb-3 text-base text-muted-foreground">أحدث المنتجات المضافة أو المحدَّثة في السوق — أي تعديل للمنتج يعيد رفعه إلى الأعلى.</p>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {newest.map((o) => (
              <OfferMiniCard key={o.id} o={o} />
            ))}
            {offers.isLoading && <p className="text-muted-foreground">جارِ التحميل...</p>}
          </div>
        </section>
      )}


      <section>
        <h2 className="mb-3 text-xl font-bold">🏪 الدكاكين القريبة منك</h2>
        <div className="mb-3"><NearestButton location={location} /></div>
        {shops.isError && !offlineShops && (
          <p className="text-destructive">تعذّر تحميل الدكاكين — تحقق من الاتصال وحاول مجدداً</p>
        )}
        {shownShops.length === 0 && !shops.isLoading && !shops.isError && (
          <p className="text-muted-foreground">لا توجد دكاكين بعد</p>
        )}
        <ul className="space-y-2">
          {sortedShops.map((s) => (
            <li key={s.id}>
              <Link to="/shop/$shopId" params={{ shopId: s.id }} className="block rounded-2xl border border-border bg-card p-4 shadow-soft active:scale-[0.99]">
              <div className="flex items-center justify-between">
                <p className="text-lg font-bold">{s.name} <DemoBadge show={s.is_demo} /></p>
                <span className="text-base text-muted-foreground">{formatDistance(shopDistance(s, pos))}</span>
              </div>
              <p className="text-base text-muted-foreground">📍 {s.address}</p>
              <OpenBadge shop={s} />
              </Link>
            </li>
          ))}
        </ul>
        {shownShops.length > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            مفتوح الآن: {shownShops.filter((s) => isShopOpen(s) && !isShopTemporarilyClosed(s)).length} من {shownShops.length}
          </p>
        )}
      </section>


      {!comfortable && (
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xl font-bold">🗺️ خريطة القرية</h2>
            <Link to="/map" className="text-lg font-bold text-primary">تكبير الخريطة</Link>
          </div>
          <MapBox shops={shownShops} height={220} />
        </section>
      )}
      {!comfortable && (
        <section className="rounded-2xl border border-border bg-card p-4 text-center shadow-soft">
          <h2 className="text-xl font-bold">ادعُ جارك</h2>
          <p className="mt-1 text-base text-muted-foreground">عندك جار عنده دكان؟ ادعُه يفتح دكانه في السوق أو يحمّل التطبيق.</p>
          <a href={inviteNeighbourLink()} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-3 text-lg font-bold text-primary-foreground shadow-soft">ادعُ جارك عبر واتساب</a>
        </section>
      )}
      <section className="pb-2 text-center">
            <a href="https://apps-showcase.pages.dev" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-3 text-lg font-bold text-primary-foreground shadow-soft">تطبيقاتنا</a>
      </section>
    </main>
  );
}
