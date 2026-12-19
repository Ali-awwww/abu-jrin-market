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
      (err) => {
        setLocating(false);
        setLocationError(locationErrorMessage(err.code, located));
      },
      { timeout: 8000 },
    );
  }, [located]);

  return { pos, located, locating, locationError, requestLocation };
}

/**
 * رسالة خطأ الموقع حسب error.code (كونان): المهلة/التعذر ليست رفض
 * إذن — «لم يُسمح بالموقع» تُقال عند PERMISSION_DENIED (1) فقط.
 * إعادة طلب فاشلة بعد نجاح: يبقى آخر موضع محدَّد هو المستعمل
 * وتقول الرسالة ذلك صراحة ولا تدّعي مركز القرية (كونان 2026-12-16).
 */
export function locationErrorMessage(code: number, located: boolean): string {
  const fallback = located
    ? "تُعرض المسافات من آخر موقع محدَّد لك."
    : "تُعرض المسافات من مركز القرية.";
  if (code === 1) return `لم يُسمح بالموقع — ${fallback}`;
  if (code === 3) return `انتهت مهلة تحديد الموقع — ${fallback} حاول مجدداً.`;
  return `تعذّر تحديد موقعك الآن — ${fallback} حاول مجدداً.`;
}
