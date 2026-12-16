import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { OfferCard } from "@/components/market/OfferCard";
import { useBuyerLocation } from "@/components/market/useLocation";
import { NearestButton } from "@/components/market/NearestButton";
import { fetchOffers, fetchShops, shopDistance } from "@/lib/market";
import { loadFavorites } from "@/lib/local";

export const Route = createFileRoute("/favorites")({
  head: () => ({
    meta: [
      { title: "مفضلتي — سوق قرية أبو جرين" },
      { name: "description", content: "منتجاتك ودكاكينك المحفوظة في سوق أبو جرين." },
      { property: "og:title", content: "مفضلتي في سوق أبو جرين" },
      { property: "og:description", content: "المنتجات والدكاكين المحفوظة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: FavoritesPage,
});

/**
 * المفضلة (84): زر قلب + قائمة «مفضلتي» معاً — قلب بلا قائمة لا قيمة له.
 * محفوظة على هذا الجهاز فقط (localStorage)؛ مسح بيانات المتصفح أو
 * تبديل الجهاز يفقدها — موضّح أدناه لا مفاجأة.
 */
function FavoritesPage() {
  const location = useBuyerLocation();
  const pos = location.pos;
  const fav = loadFavorites();
  const offers = useQuery({ queryKey: ["offers", "all"], queryFn: () => fetchOffers({}) });
  const shops = useQuery({ queryKey: ["shops"], queryFn: fetchShops });
  const favOffers = (offers.data ?? []).filter((o) => fav.products.includes(o.id));
  const favShops = (shops.data ?? []).filter((s) => fav.shops.includes(s.id));

  return (
    <main className="space-y-4 px-4 pt-6">
      <h1 className="text-2xl font-extrabold">❤️ مفضلتي</h1>
      <p className="text-base text-muted-foreground">محفوظة على هذا الجهاز فقط — إن مسحت بيانات المتصفح أو بدّلت جهازك ستفقدها.</p>

      <NearestButton location={location} />
      <h2 className="text-xl font-bold">المنتجات المحفوظة</h2>
      {offers.isLoading && <p className="text-muted-foreground">جارِ التحميل...</p>}
      {offers.isError && <p className="text-destructive">تعذّر تحميل المنتجات — تحقق من الاتصال وحاول مجدداً</p>}
      {!offers.isLoading && !offers.isError && favOffers.length === 0 && (
        <p className="text-muted-foreground">لا منتجات محفوظة بعد — اضغط قلب 🤍 على أي منتج ليظهر هنا.</p>
      )}
      <div className="space-y-3">
        {favOffers.map((o) => (
          <OfferCard key={o.id} offer={o} distance={shopDistance(o.shop, pos)} />
        ))}
      </div>

      <h2 className="text-xl font-bold">الدكاكين المحفوظة</h2>
      {shops.isLoading && <p className="text-muted-foreground">جارِ التحميل...</p>}
      {shops.isError && <p className="text-destructive">تعذّر تحميل الدكاكين — تحقق من الاتصال وحاول مجدداً</p>}
      {!shops.isLoading && !shops.isError && favShops.length === 0 && (
        <p className="text-muted-foreground">لا دكاكين محفوظة بعد — اضغط «احفظ الدكان» في صفحة أي دكان.</p>
      )}
      <ul className="space-y-2">
        {favShops.map((s) => (
          <li key={s.id}>
            <Link to="/shop/$shopId" params={{ shopId: s.id }} className="block rounded-2xl border border-border bg-card p-4 shadow-soft">
              <p className="text-lg font-bold">🏪 {s.name}</p>
              <p className="text-base text-muted-foreground">📍 {s.address}</p>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
