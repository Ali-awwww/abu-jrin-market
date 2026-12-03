import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import type { Shop } from "@/lib/market";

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
  const { user, isAdmin, loading } = useAuth();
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
  if (loading) return null;
  if (!user || !isAdmin)
    return (
      <main className="p-6 text-center text-xl">
        هذه الصفحة للمشرف فقط. <Link to="/account" className="font-bold text-primary">الدخول</Link>
      </main>
    );

  async function approve(id: string) {
    const { error } = await supabase.from("shops").update({ status: "approved" }).eq("id", id);
    if (error) return void toast.error("تعذرت الموافقة");
    toast.success("تمت الموافقة على الدكان");
    qc.invalidateQueries({ queryKey: ["pending-shops"] });
    qc.invalidateQueries({ queryKey: ["shops"] });
  }
  async function reject(id: string) {
    const { error } = await supabase.from("shops").update({ status: "rejected" }).eq("id", id);
    if (error) return void toast.error("تعذر الرفض");
    toast.success("تم رفض الطلب");
    qc.invalidateQueries({ queryKey: ["pending-shops"] });
  }
    

  return (
    <main className="space-y-4 px-4 pt-6">
      <h1 className="text-2xl font-extrabold">✅ دكاكين بانتظار الموافقة</h1>
      {pending.data?.length === 0 && <p className="text-xl text-muted-foreground">لا يوجد دكاكين جديدة.</p>}
      {pending.data?.map((s) => (
        <div key={s.id} className="space-y-1 rounded-2xl border border-border bg-card p-4 text-lg shadow-soft">
          <p className="text-xl font-bold">🏪 {s.name}</p>
          <p>👤 {s.owner_name}</p>
          <p dir="ltr" className="text-right">📞 {s.phone}</p>
          <p>📍 {s.address || "—"} {s.lat != null && "(محدد على الخريطة)"}</p>
          <Button size="xl" className="mt-2 w-full" onClick={() => approve(s.id)}>موافقة</Button>
          <Button size="xl" variant="destructive"  className="mt-2 w-full" onClick={() => reject(s.id)}>رفض</Button>
        </div>
      ))}
      <section className="space-y-2">
        <h2 className="text-2xl font-extrabold">⚠️ بلاغات أهل القرية</h2>
        <p className="text-base text-muted-foreground">بلاغ واحد يصل فعلاً يكفي — راجعه واتخذ إجراءً؛ لا إخفاء تلقائي لأي منتج أو دكان.</p>
        {reports.isError && <p className="text-destructive">تعذّر تحميل البلاغات</p>}
        {reports.data?.length === 0 && <p className="text-xl text-muted-foreground">لا بلاغات معلّقة.</p>}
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
                const { error } = await supabase.from("market_reports").update({ resolved: true }).eq("id", r.id);
                if (error) return void toast.error("تعذّرت المعالجة");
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
