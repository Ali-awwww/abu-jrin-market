import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * هل خطأ getUser رفضٌ قاطع من الخادم (جلسة باطلة) أم تعذّر وصول؟
 * انقطاع الشبكة يرجع AuthRetryableFetchError بلا حالة HTTP قاطعة،
 * ورفض الجلسة يرجع 400/401/403. عند تعذّر الوصول تبقى الجلسة
 * المحفوظة هي الحقيقة المعروضة (كونان 2026-12-16).
 */
export function isDefinitiveAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: unknown; status?: unknown };
  if (e.name === "AuthRetryableFetchError") return false;
  return typeof e.status === "number" && e.status >= 400 && e.status < 500 && e.status !== 429;
}

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    // حدث الجلسة (يشمل الجلسة المحفوظة عند الفتح) هو مصدر الحالة
    // وloading؛ getUser تحقق خادمي لا يدهس جلسة محفوظة عند فشل
    // الشبكة، ولا يعيد مستخدماً خرج أثناء انتظار الطلب.
    // خروج أو تبديل حساب أثناء انتظار getUser يحسم الحالة ولا
    // تُطبَّق نتيجته القديمة؛ حدث الجلسة الأولي وحده لا يمنعها.
    let firstUserId: string | null | undefined;
    let userChangedDuringCheck = false;
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      const id = session?.user?.id ?? null;
      if (firstUserId === undefined) firstUserId = id;
      else if (id !== firstUserId) userChangedDuringCheck = true;
      setUser(session?.user ?? null);
      setLoading(false);
    });
    supabase.auth
      .getUser()
      .then(({ data, error }) => {
        if (userChangedDuringCheck) return; // حدث أحدث حسم الحالة.
        if (error) {
          if (isDefinitiveAuthError(error)) setUser(null);
          // غير ذلك (لا اتصال): تبقى الجلسة المحفوظة كما عرضها الحدث.
        } else {
          setUser(data.user ?? null);
        }
        setLoading(false);
      })
      .catch(() => {
        if (!userChangedDuringCheck) setLoading(false);
      });
    return () => sub.subscription.unsubscribe();
  }, []);
  const roles = useQuery({
    queryKey: ["roles", user?.id],
    enabled: !!user,
    queryFn: async () => {
      // فشل تحميل الأدوار ليس «ليس مشرفاً» (كونان 2026-12-17):
      // يُرمى الخطأ فتظهر حالة خطأ صريحة مع إعادة محاولة، ولا
      // يختفي زر الإدارة بصمت عن المشرف.
      const { data, error } = await supabase.from("user_roles").select("role").eq("user_id", user!.id);
      if (error) throw error;
      return (data ?? []).map((r) => r.role);
    },
  });
  return {
    user,
    loading,
    isAdmin: !!roles.data?.includes("admin"),
    rolesError: !!user && roles.isError,
    rolesLoading: !!user && roles.isLoading,
    retryRoles: () => roles.refetch(),
  };
}
