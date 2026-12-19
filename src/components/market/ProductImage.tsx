// صورة منتج تحترم وضع توفير البيانات (105): عند تفعيله لا تُحمَّل الصورة
// تلقائياً — يظهر نص وأسعار فقط مع زر «اضغط لعرض الصورة» يحمّلها عند
// الطلب. الصورة ليست الثقة وحدها، لكنها لا تُخفى نهائياً.
import { useRef, useState } from "react";
import { isDataSaver } from "@/lib/local";
import { renewSignedPhotoUrl } from "@/lib/market";

export function ProductImage({
  src, photoPath, alt, className,
}: {
  src?: string | null | undefined;
  /** مسار الصورة في التخزين لتجديد رابطها الموقّع عند انتهائه. */
  photoPath?: string | null | undefined;
  className?: string;
  alt: string;
}) {
  // الإذن مربوط بمصدر الصورة نفسه (كونان 2026-12-17): عرض صورة
  // منتج لا يسري على المنتج التالي عند إعادة استعمال المكوّن.
  const [shownSrc, setShownSrc] = useState<string | null>(null);
  // رابط موقّع منتهٍ (ساعة واحدة — كونان): عند خطأ التحميل يُجدَّد
  // الرابط مرة واحدة من المسار، وإن تعذّر يظهر بديل صادق لا صورة
  // مكسورة. الحالة مربوطة بالمصدر فلا تسري على منتج تالٍ.
  const [renewed, setRenewed] = useState<{ forSrc: string; url: string } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const renewingRef = useRef<string | null>(null);
  const dataSaver = isDataSaver() && shownSrc !== src;
  const effectiveSrc = renewed && renewed.forSrc === src ? renewed.url : src;
  if (!src || failedSrc === src) {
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
  return (
    <img
      src={effectiveSrc ?? undefined}
      alt={alt}
      className={className}
      loading="lazy"
      onError={() => {
        // خطأ على الرابط المجدَّد نفسه أو بلا مسار: بديل فوري.
        if (!photoPath || (renewed && renewed.forSrc === src) || renewingRef.current === src) {
          setFailedSrc(src);
          return;
        }
        renewingRef.current = src;
        void renewSignedPhotoUrl(photoPath).then((url) => {
          renewingRef.current = null;
          if (url && url !== src) setRenewed({ forSrc: src, url });
          else setFailedSrc(src);
        });
      }}
    />
  );
}
