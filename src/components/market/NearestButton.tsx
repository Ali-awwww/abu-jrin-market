import type { BuyerLocation } from "./useLocation";

/**
 * زر «الأقرب إليّ» (كونان 2026-12-15): الموقع الدقيق لا يُطلب إلا
 * بضغط هذا الزر؛ قبله المسافات من مركز القرية ويقول الزر ذلك.
 */
export function NearestButton({ location }: { location: BuyerLocation }) {
  const { located, locating, locationError, requestLocation } = location;
  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={requestLocation}
        disabled={locating}
        className="rounded-xl border border-primary px-4 py-2 text-base font-bold text-primary disabled:opacity-60"
      >
        {locating ? "جارٍ تحديد موقعك…" : located ? "📍 الأقرب إليّ — موقعك محدَّد" : "📍 الأقرب إليّ"}
      </button>
      {!located && !locationError && (
        <p className="text-sm text-muted-foreground">المسافات الآن من مركز القرية — اضغط الزر لترتيبها من موقعك.</p>
      )}
      {locationError && <p className="text-sm text-destructive">{locationError}</p>}
    </div>
  );
}
