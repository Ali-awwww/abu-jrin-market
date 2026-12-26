export function PagePending() {
  return (
    <main className="space-y-4 px-4 pt-4" aria-busy="true">
      {/* إعلان لقارئ الشاشة (كونان 2026-12-21): الهيكل وحده كان
          صفحة صامتة فارغة، والنبض بلا احترام تقليل الحركة. */}
      <p role="status" className="sr-only">جارٍ التحميل…</p>
      <div className="h-16 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
      <div className="h-40 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
      <div className="h-40 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
    </main>
  );
}
