import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { OfferCard } from "@/components/market/OfferCard";
import { PhotoReminder } from "@/components/market/PhotoReminder";
import { useBuyerLocation } from "@/components/market/useLocation";
import { useAuth } from "@/lib/auth";
import { categoryDescription, fetchOffers, fetchProduct, formatSyp, sameNameOffers, shopDistance } from "@/lib/market";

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

function ProductPage() {
  const { productId } = Route.useParams();
  const pos = useBuyerLocation();
  const q = useQuery({ queryKey: ["product", productId], queryFn: () => fetchProduct(productId) });
  const { user } = useAuth();
  const navigate = useNavigate();
  if (q.isLoading) return <p className="p-6 text-center text-xl text-muted-foreground">جارِ التحميل...</p>;
  const o = q.data;
  if (!o) return <p className="p-6 text-center text-xl text-muted-foreground">المنتج غير موجود</p>;
  const isOwner = !!user && o.shop.owner_id === user.id;
  return (
    <main className="space-y-4 px-4 pt-4">
      {o.photoSrc && <img src={o.photoSrc} alt={o.name} className="h-56 w-full rounded-2xl object-cover" />}
      <p className="text-base text-muted-foreground">القسم: {o.category}</p>
      {categoryDescription(o.category) ? <p className="text-base text-muted-foreground">{categoryDescription(o.category)}</p> : null}
      {o.description ? <p className="text-lg">{o.description}</p> : null}
      {isOwner && (
        <PhotoReminder productId={o.id} updatedAt={o.updated_at} hasPhoto={!!o.photo_url} onUpdateNow={() => navigate({ to: "/my-shop" })} />
      )}
      <OfferCard offer={o} distance={shopDistance(o.shop, pos)} />
      <PriceComparison name={o.name} currentId={o.id} />
      <Link to="/search" search={{ q: o.name, cat: undefined }} className="block rounded-2xl border-2 border-primary bg-card py-3 text-center text-lg font-bold text-primary">
        قارن سعر {o.name} في كل الدكاكين
      </Link>
    </main>
  );
}

/**
 * جدول مقارنة سعر المنتج نفسه عبر الدكاكين داخل صفحة المنتج:
 * نفس استعلام البحث بالاسم مع فلترة مطابقة الاسم حرفياً، الأرخص أولاً،
 * والمنتج الحالي نفسه مستثنًى. عميل فقط، بلا تهجير.
 * لا شيء يُعرض عند الخطأ أو عند عدم وجود دكان آخر يبيع الاسم نفسه.
 */
export function PriceComparison({ name, currentId }: { name: string; currentId: string }) {
  const q = useQuery({ queryKey: ["compare", name], queryFn: () => fetchOffers({ q: name }) });
  if (q.isLoading) return <p className="text-base text-muted-foreground">جارِ تحميل المقارنة...</p>;
  if (q.isError || !q.data) return null;
  const rows = sameNameOffers(q.data, name).filter((o) => o.id !== currentId);
  if (!rows.length) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-soft">
      <h2 className="mb-3 text-xl font-bold">💰 قارن سعر {name} في كل الدكاكين</h2>
      <ul className="space-y-2">
        {rows.map((o) => (
          <li key={o.id}>
            <Link to="/product/$productId" params={{ productId: o.id }} className="flex items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
              <span className="text-lg font-bold">🏪 {o.shop.name}</span>
              <span className="text-lg font-extrabold text-primary">{formatSyp(o.price_syp)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
