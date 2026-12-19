import { Component, lazy, Suspense, useState, type ComponentProps, type ReactNode } from "react";
import { ClientOnly } from "@tanstack/react-router";

/**
 * حد خطأ محلي حول الخريطة (كونان): فشل تحميل قطعة الخريطة (lazy)
 * كان يصعد إلى خطأ الجذر فيبتلع الصفحة كلها، و«حاول مجدداً» هناك
 * يعيد رسم القطعة المرفوضة نفسها. هنا بديل صادق في موضع الخريطة
 * فقط، وإعادة المحاولة تعيد إنشاء القطعة فتُحمَّل فعلاً من جديد.
 */
export class MapErrorBoundary extends Component<
  { children: ReactNode; height?: number | undefined; onRetry?: () => void },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (this.state.failed) {
      return (
        <div
          style={{ height: this.props.height ?? 260 }}
          className="flex w-full flex-col items-center justify-center gap-3 rounded-2xl bg-muted p-4 text-center"
        >
          <p className="text-lg font-bold text-muted-foreground">
            تعذّر تحميل الخريطة — بقية الصفحة تعمل، والدكاكين في القائمة أدناه.
          </p>
          <button
            type="button"
            className="rounded-xl bg-primary px-5 py-2 text-lg font-bold text-primary-foreground"
            onClick={() => {
              this.setState({ failed: false });
              this.props.onRetry?.();
            }}
          >
            حاول مجدداً
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function MapBox(props: ComponentProps<typeof import("./VillageMap").default>) {
  const fallback = (
    <div style={{ height: props.height ?? 260 }} className="flex w-full animate-pulse items-center justify-center rounded-2xl bg-muted text-lg font-bold text-muted-foreground">جارِ تحميل الخريطة...</div>
  );
  // إعادة المحاولة تُنشئ lazy جديداً: القطعة المرفوضة لا تُعاد كما هي.
  const [attempt, setAttempt] = useState(0);
  const VillageMap = lazy(() => import("./VillageMap"));
  return (
    <ClientOnly fallback={fallback}>
      <MapErrorBoundary height={typeof props.height === "number" ? props.height : undefined} onRetry={() => setAttempt((a) => a + 1)}>
        <Suspense key={attempt} fallback={fallback}>
          <VillageMap {...props} />
        </Suspense>
      </MapErrorBoundary>
    </ClientOnly>
  );
}
