import { useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { decidePendingShop, type Shop } from "@/lib/market";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "الموافقة على الدكاكين — سوق أبو جرين" },
      { name: "description", content: "صفحة المشرف للموافقة على الدكاكين الجديدة أو رفضها." },
      { property: "og:title", content: "إدارة سوق أبو جرين" },
      { property: "og:description", content: "الموافقة على الدكاكين الجديدة أو رفضها." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Admin,
});

function Admin() {
  const { user, isAdmin, loading, rolesLoading, rolesError, retryRoles } = useAuth();
  const qc = useQueryClient();
  const pending = useQuery({
    queryKey: ["pending-shops"],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from("shops").select("*").eq("status", "pending").order("created_at");
      if (error) throw error;
      return data as Shop[];
    },
  });
  // البلاغات (91): تصل إلى لوحة الإدارة الخاصة فقط؛ بلا إخفاء تلقائي
  // للمنتج/الدكان — الإجراء بيد الإدارة بعد المراجعة.
  const reports = useQuery({
    queryKey: ["market-reports"],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("market_reports")
        .select("id, product_id, shop_id, reason, resolved, created_at")
        .eq("resolved", false)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as { id: string; product_id: string | null; shop_id: string; reason: string; resolved: boolean; created_at: string }[];
    },
  });
  // أثناء تحميل الأدوار لا رفض كاذب «للمشرف فقط» (كونان 2026-12-20).
  if (loading || rolesLoading)
    return (
      <main className="p-6 text-center text-xl" role="status">
        جارٍ التحقق من صلاحية المشرف...
      </main>
    );
  if (user && rolesError)
    return (
      <main className="space-y-4 p-6 text-center text-xl">
        <p>تعذّر التحقق من صلاحية المشرف الآن — تحقق من اتصالك.</p>
        <Button size="xl" className="w-full" onClick={() => void retryRoles()}>إعادة المحاولة</Button>
      </main>
    );
  if (!user || !isAdmin)
    return (
      <main className="p-6 text-center text-xl">
        هذه الصفحة للمشرف فقط. <Link to="/account" className="font-bold text-primary">الدخول</Link>
      </main>
    );

  function refreshShops() {
    qc.invalidateQueries({ queryKey: ["pending-shops"] });
    qc.invalidateQueries({ queryKey: ["shops"] });
  }

  return (
    <main className="space-y-4 px-4 pt-6">
      <h1 className="text-2xl font-extrabold">✅ دكاكين بانتظار الموافقة</h1>
      {/* حالة تحميل وخطأ لقائمة المعلّقة (كونان): فشل الشبكة كان
          يظهر عنواناً فقط لا يُميَّز من التحميل ولا الفراغ. */}
      {pending.isLoading && <p className="text-xl text-muted-foreground">جارِ تحميل الدكاكين المعلّقة...</p>}
      {pending.isError && !pending.data && (
        <div className="space-y-2">
          <p className="text-xl text-destructive">تعذّر تحميل الدكاكين المعلّقة — قد يكون انقطاعاً مؤقتاً أو عطلاً في الخادم.</p>
          <Button size="xl" disabled={pending.isFetching} onClick={() => void pending.refetch()}>إعادة المحاولة</Button>
        </div>
      )}
      {pending.isSuccess && pending.data?.length === 0 && <p className="text-xl text-muted-foreground">لا يوجد دكاكين جديدة.</p>}
      {pending.data?.map((s) => (
        <div key={s.id} className="space-y-1 rounded-2xl border border-border bg-card p-4 text-lg shadow-soft">
          <p className="text-xl font-bold">🏪 {s.name}</p>
          <p>👤 {s.owner_name}</p>
          <p dir="ltr" className="text-right">📞 {s.phone}</p>
          <p>📍 {s.address || "—"} {s.lat != null && "(محدد على الخريطة)"}</p>
          <ShopDecisionButtons shopId={s.id} onRefresh={refreshShops} />
        </div>
      ))}
      <section className="space-y-2">
        <h2 className="text-2xl font-extrabold">⚠️ بلاغات أهل القرية</h2>
        <p className="text-base text-muted-foreground">بلاغ واحد يصل فعلاً يكفي — راجعه واتخذ إجراءً؛ لا إخفاء تلقائي لأي منتج أو دكان.</p>
        {reports.isLoading && <p className="text-muted-foreground">جارِ تحميل البلاغات...</p>}
        {reports.isError && <p className="text-destructive">تعذّر تحميل البلاغات</p>}
        {reports.isSuccess && reports.data?.length === 0 && <p className="text-xl text-muted-foreground">لا بلاغات معلّقة.</p>}
        {reports.data?.map((r) => (
          <div key={r.id} className="space-y-1 rounded-2xl border border-border bg-card p-4 text-lg shadow-soft">
            <p className="text-xl font-bold">{r.reason}</p>
            <p className="text-base text-muted-foreground">{r.product_id ? "على منتج" : "على دكان"} · {r.created_at.slice(0, 10)}</p>
            {r.product_id ? (
              <Link to="/product/$productId" params={{ productId: r.product_id }} className="font-bold text-primary">عرض المنتج</Link>
            ) : (
              <Link to="/shop/$shopId" params={{ shopId: r.shop_id }} className="font-bold text-primary">عرض الدكان</Link>
            )}
            <Button
              size="xl"
              variant="outline"
              className="mt-2 w-full"
              onClick={async () => {
                // صفر صفوف بلا خطأ (حُذف البلاغ تتابعياً أو سُحبت
                // الصلاحية) ليس نجاحاً (كونان 2026-12-20).
                const { data, error } = await supabase.from("market_reports").update({ resolved: true }).eq("id", r.id).select("id");
                if (error || !data?.length) {
                  qc.invalidateQueries({ queryKey: ["market-reports"] });
                  return void toast.error("تعذّرت المعالجة — قد يكون البلاغ عولج أو حُذف");
                }
                toast.success("تمت معالجة البلاغ");
                qc.invalidateQueries({ queryKey: ["market-reports"] });
              }}
            >
              تمت المعالجة
            </Button>
          </div>
        ))}
      </section>
    </main>
  );
}

/**
 * زرّا موافقة/رفض دكان بانتظار القرار.
 * حالة تنفيذ واحدة تعطّل الزرّين معاً أثناء تنفيذ أيٍّ منهما، فلا
 * ينطلق تحديثان متسابقان (موافقة ثم رفض سريعاً) تحسمهما آخر
 * استجابة. الحارس ref يمنع أيضاً نقرة ثانية قبل إعادة الرسم.
 * decidePendingShop نفسها مقيّدة بـ status='pending' وتفحص الصفوف
 * المعدّلة: إن تغيّرت الحالة قبل القرار تظهر رسالة صادقة وتُحدَّث
 * القائمة، بلا رسالة نجاح كاذبة. يُعاد تفعيل الزرّين عند الانتهاء
 * نجاحاً أو فشلاً.
 */
export function ShopDecisionButtons({ shopId, onRefresh }: { shopId: string; onRefresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function decide(decision: "approved" | "rejected") {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const res = await decidePendingShop(shopId, decision);
      if (!res.ok) {
        if (res.error === "already-decided") {
          toast.error("تغيّرت حالة هذا الدكان قبل قرارك — حدّثنا القائمة");
          onRefresh();
        } else {
          toast.error(decision === "approved" ? "تعذرت الموافقة" : "تعذر الرفض");
        }
        return;
      }
      toast.success(decision === "approved" ? "تمت الموافقة على الدكان" : "تم رفض الطلب");
      onRefresh();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="xl" className="mt-2 w-full" disabled={busy} onClick={() => decide("approved")}>موافقة</Button>
      <Button size="xl" variant="destructive" className="mt-2 w-full" disabled={busy} onClick={() => decide("rejected")}>رفض</Button>
    </>
  );
}
