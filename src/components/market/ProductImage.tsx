// صورة منتج تحترم وضع توفير البيانات (105): عند تفعيله لا تُحمَّل الصورة
// تلقائياً — يظهر نص وأسعار فقط مع زر «اضغط لعرض الصورة» يحمّلها عند
// الطلب. الصورة ليست الثقة وحدها، لكنها لا تُخفى نهائياً.
import { useState } from "react";
import { isDataSaver } from "@/lib/local";

export function ProductImage({
  src, alt, className,
}: { src?: string | null | undefined; className?: string; alt: string }) {
  // الإذن مربوط بمصدر الصورة نفسه (كونان 2026-12-17): عرض صورة
  // منتج لا يسري على المنتج التالي عند إعادة استعمال المكوّن.
  const [shownSrc, setShownSrc] = useState<string | null>(null);
  const dataSaver = isDataSaver() && shownSrc !== src;
  if (!src) {
    return (
      <div className={`flex items-center justify-center bg-secondary text-4xl ${className ?? ""}`}>🧺</div>
    );
  }
  if (dataSaver) {
    return (
      <button
        type="button"
        // الزر قد يعيش داخل رابط بطاقة (OfferMiniCard في الرئيسية):
        // الضغطة لعرض الصورة في مكانها فقط، لا لتنقّل الرابط الأب.
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setShownSrc(src ?? null);
        }}
        className={`flex flex-col items-center justify-center gap-1 border border-dashed border-input bg-secondary text-center text-sm font-bold text-muted-foreground ${className ?? ""}`}
      >
        <span className="text-2xl">🖼️</span>
        اضغط لعرض الصورة
      </button>
    );
  }
  return <img src={src} alt={alt} className={className} loading="lazy" />;
}
