import { Phone, MessageCircle, MapPin, Navigation } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@tanstack/react-router";
import { OpenBadge } from "./OpenBadge";
import { DemoBadge } from "./DemoBadge";
import { ProductImage } from "./ProductImage";
import {
  directionsLink, formatDistance, formatSyp, formatUsd, hasUsdPrice, intlPhone, isExpiringSoon, isProductAvailable, isProductExpired, isShopTemporarilyClosed, recordProductEvent, whatsappLink, type Offer,
} from "@/lib/market";
import { isFavoriteProduct, toggleFavoriteProduct } from "@/lib/local";

export function OfferCard({
  offer, cheapest, nearest, distance,
}: { offer: Offer & { photoSrc?: string | null }; cheapest?: boolean; nearest?: boolean; distance: number | null }) {
  const s = offer.shop;
  // (79 — v1.5.11، والبند 117): النافد = مبدّل التوفر مغلق أو الكمية
  // صفر. كان `out` يغيّر النص فقط ويبقى زر واتساب/الاتصال عاملاً
  // فيصل طلب حجز عن منتج نافد — الآن تُخفى الأزرار كلها للنافد
  // كالمنتهي والمغلق مؤقتاً، في القوائم وفي صفحة المنتج معاً.
  const out = !isProductAvailable(offer);
  // الدكان المغلق مؤقتاً (101): تتوقف أزرار الحجز والتواصل عنه مؤقتاً.
  const tempClosed = isShopTemporarilyClosed(s);
  // N3: منتج منتهٍ — بلا أزرار اتصال/حجز واتساب (صفحة المنتج تعرض
  // البطاقة مع fetchProduct بلا تصفية، فكانت الثغرة هنا حقيقية).
  // شارة «منتهٍ» ظاهرة، والمفضلة والاتجاهات تبقيان.
  const expired = isProductExpired(offer);
  const [fav, setFav] = useState(() => isFavoriteProduct(offer.id));
  const toggleFav = () => {
    const on = toggleFavoriteProduct(offer.id);
    setFav(on);
    if (on) void recordProductEvent(offer.id, s.id, "save");
  };
  return (
    <article
      className={`rounded-2xl border-2 bg-card p-4 shadow-soft ${cheapest ? "border-accent" : nearest ? "border-primary" : "border-border"}`}
    >
      <div className="mb-2 flex flex-wrap gap-2">
        {cheapest && <span className="rounded-full bg-accent px-3 py-1 text-sm font-bold text-accent-foreground">💰 الأرخص</span>}
        {nearest && <span className="rounded-full bg-primary px-3 py-1 text-sm font-bold text-primary-foreground">📍 الأقرب</span>}
        {offer.condition === "used" && <span className="rounded-full bg-secondary px-3 py-1 text-sm font-bold">مستعمل</span>}
        {isExpiringSoon(offer) && <span className="rounded-full bg-accent px-3 py-1 text-sm font-bold text-accent-foreground">⏳ قارب على الانتهاء</span>}
        {expired && <span className="rounded-full bg-destructive px-3 py-1 text-sm font-bold text-destructive-foreground">منتهٍ — لا يُعرض للبيع</span>}
        {out && !expired && <span className="rounded-full bg-destructive px-3 py-1 text-sm font-bold text-destructive-foreground">نافد — لا حجز حالياً</span>}
        <button
          type="button"
          onClick={toggleFav}
          aria-label={fav ? "أزل من المفضلة" : "احفظ في المفضلة"}
          aria-pressed={fav}
          className="ms-auto rounded-full border border-border bg-card px-3 py-1 text-lg font-bold"
        >
          {fav ? "❤️ محفوظ" : "🤍 احفظه"}
        </button>
      </div>
      <div className="flex gap-3">
        <ProductImage src={offer.photoSrc} photoPath={offer.photo_url} alt={offer.name} className="size-24 shrink-0 rounded-xl object-cover" />
        <div className="min-w-0 flex-1">
          <h3 className="text-xl font-bold"><Link to="/product/$productId" params={{ productId: offer.id }} className="underline-offset-4 hover:underline">{offer.name}</Link></h3>
          {offer.description ? <p className="text-base text-muted-foreground">{offer.description}</p> : null}
          {/* (181 — v1.5.13): كتلة السعر لا تتفتت كلمةً كلمةً — كل سعر وحدة
              nowrap مستقلة (القديم وحده، والجديد وحده)، والسطر يلتف بين
              الوحدتين فقط عند الضيق. nowrap على السطر كله كان يُفيض
              السعرين معاً خارج البطاقة (ثبت بالتصيير على 360: 198 بكسل
              في 173 متاحة). وعلى الضيق يصغّر الخط درجة بدل الالتفاف. */}
          <p className="text-xl font-extrabold text-primary sm:text-2xl">
            {offer.old_price_syp != null && offer.old_price_syp > offer.price_syp && (
              <span className="me-2 whitespace-nowrap text-base font-normal text-muted-foreground line-through sm:text-lg">{formatSyp(offer.old_price_syp)}</span>
            )}{" "}
            <span className="whitespace-nowrap">{formatSyp(offer.price_syp)} / {offer.unit}</span>
          </p>
          {/* (183 — v1.5.13): سطر الدولار مخفي كله حين يكون أقل من سنت —
              الحقل الفارغ يُخزَّن صفراً فكان يظهر «$0.00»؛ والوحدة ملتصقة
              بالدولار بلا مسافة قابلة للكسر حول «/». */}
          {hasUsdPrice(offer.price_usd) && (
            <p className="whitespace-nowrap text-base font-semibold text-muted-foreground sm:text-lg">
              <span className="whitespace-nowrap">{formatUsd(offer.price_usd)} / {offer.unit}</span>
            </p>
          )}
          <p className={`text-base font-medium ${out ? "text-destructive" : ""}`}>
            {out ? "نفدت الكمية" : `متوفر: ${offer.stock} ${offer.unit}`}
          </p>
        </div>
      </div>
      <div className="mt-3 space-y-1 border-t border-border pt-3">
        <p className="text-lg font-bold"><Link to="/shop/$shopId" params={{ shopId: s.id }}>🏪 {s.name}</Link> <DemoBadge show={s.is_demo} /></p>
        <p className="flex items-center gap-1 text-base text-muted-foreground">
          <MapPin className="size-4" /> {s.address} {distance != null && `· ${formatDistance(distance)}`}
        </p>
        {/* الرقم نفسه يُخفى عند الانتهاء/النفاد/الإغلاق المؤقت (كونان):
            إخفاء الأزرار مع بقاء الرقم ظاهراً يتيح الاتصال اليدوي. */}
        {!expired && !out && !tempClosed && (
          <p className="text-base text-muted-foreground" dir="ltr" style={{ textAlign: "right" }}>📞 {s.phone}</p>
        )}
        <OpenBadge shop={s} />
      </div>
      {expired ? (
        <p className="mt-3 rounded-xl bg-muted p-3 text-center text-base font-bold">هذا المنتج منتهي الصلاحية — لا حجز ولا تواصل عنه</p>
      ) : out ? (
        <p className="mt-3 rounded-xl bg-muted p-3 text-center text-base font-bold">نفدت الكمية — لا حجز حتى يعود التوفر</p>
      ) : tempClosed ? (
        <p className="mt-3 rounded-xl bg-muted p-3 text-center text-base font-bold">الدكان مغلق مؤقتاً — الحجز والتواصل متوقفان حتى يعود</p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button asChild size="xl">
            <a href={`tel:+${intlPhone(s.phone)}`} onClick={() => void recordProductEvent(offer.id, s.id, "contact")}><Phone /> اتصل بالدكان</a>
          </Button>
          <Button asChild size="xl" variant="whatsapp">
            <a href={whatsappLink(s.phone, offer.name, offer.unit)} target="_blank" rel="noopener" onClick={() => void recordProductEvent(offer.id, s.id, "contact")}>
              <MessageCircle /> تواصل واتساب
            </a>
          </Button>
        </div>
      )}
      <a href={directionsLink(s)} target="_blank" rel="noopener" className="mt-2 flex items-center justify-center gap-1 text-base font-medium text-primary">
        <Navigation className="size-4" /> الاتجاهات إلى الدكان
      </a>
      <p className="mt-1 text-center text-sm text-muted-foreground">استلام من الدكان فقط · الدفع نقداً عند الاستلام</p>
      <p className="mt-1 text-center text-sm font-bold text-destructive">ادفع نقداً عند الاستلام فقط — لا تحوّل أي مبلغ مقدماً لأي سبب</p>
    </article>
  );
}
