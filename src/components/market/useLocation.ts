import { useCallback, useState } from "react";
import { VILLAGE_CENTER } from "@/lib/market";

export type BuyerLocation = {
  /** الموضع المستعمل للترتيب/المسافة: مركز القرية افتراضياً. */
  pos: [number, number];
  /** هل حُدّد موضع المشتري فعلاً بطلب صريح منه؟ */
  located: boolean;
  /** طلب جارٍ الآن (بعد ضغط الزر). */
  locating: boolean;
  /** رسالة صادقة عند رفض الإذن/تعذّر التحديد، وإلا null. */
  locationError: string | null;
  /** يطلب إذن الموقع — يُستدعى من ضغط زر «الأقرب إليّ» فقط. */
  requestLocation: () => void;
};

/**
 * موضع المشتري لترتيب الدكاكين حسب المسافة (كونان 2026-12-15):
 * لا طلب موقع دقيق عند تركيب الصفحة أبداً — الافتراضي مركز القرية،
 * ولا يُطلب الإذن إلا حين يضغط المشتري زر «الأقرب إليّ» بنفسه.
 */
export function useBuyerLocation(): BuyerLocation {
  const [pos, setPos] = useState<[number, number]>(VILLAGE_CENTER);
  const [located, setLocated] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationError(
        located
          ? "جهازك لا يدعم تحديد الموقع — تُعرض المسافات من آخر موقع محدَّد لك."
          : "جهازك لا يدعم تحديد الموقع — تُعرض المسافات من مركز القرية.",
      );
      return;
    }
    setLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPos([p.coords.latitude, p.coords.longitude]);
        setLocated(true);
        setLocating(false);
      },
      () => {
        setLocating(false);
        // إعادة طلب فاشلة بعد نجاح: يبقى آخر موضع محدَّد فعلاً هو المستعمل،
        // فالرسالة تقول ذلك صراحة ولا تدّعي مركز القرية (كونان 2026-12-16).
        setLocationError(
          located
            ? "تعذّر تحديث موقعك — تُعرض المسافات من آخر موقع محدَّد لك."
            : "لم يُسمح بالموقع — تُعرض المسافات من مركز القرية.",
        );
      },
      { timeout: 8000 },
    );
  }, [located]);

  return { pos, located, locating, locationError, requestLocation };
}
