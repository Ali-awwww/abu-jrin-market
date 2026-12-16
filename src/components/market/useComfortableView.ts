import { useEffect, useState } from "react";
import { COMFORTABLE_VIEW_EVENT, isComfortableView } from "@/lib/local";

/**
 * «عرض مريح» حيّاً (كونان 2026-12-16): يبدأ من الحفظ المحلي ثم
 * يتبع حدث التبديل فوراً في الصفحة نفسها — بلا تحديث صفحة.
 */
export function useComfortableView(): boolean {
  const [comfortable, setComfortable] = useState(() => isComfortableView());
  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      setComfortable(typeof detail === "boolean" ? detail : isComfortableView());
    };
    window.addEventListener(COMFORTABLE_VIEW_EVENT, onChange);
    return () => window.removeEventListener(COMFORTABLE_VIEW_EVENT, onChange);
  }, []);
  return comfortable;
}
