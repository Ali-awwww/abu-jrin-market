// ملكية الدكان (v1.5.14): الفحص الوحيد في التطبيق، مستخرجاً من
// my-shop.tsx حرفياً (نفس queryKey) ليستخدمه
// «دكاني» ومسار «دفتر الديون» معاً بدل نسخ الاستعلام مرتين.
// «صاحب دكان» = مستخدم مسجَّل + صف في shops حيث owner_id == user.id
// + status === "approved" — لا مفهوم مصادقة جديد ولا دور جديد.

import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { pickMyShop, type Shop } from "@/lib/market";

export function useMyShop() {
  const { user, loading } = useAuth();
  const shop = useQuery({
    queryKey: ["my-shop", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("shops").select("*").eq("owner_id", user!.id);
      // فشل الاستعلام ليس «لا دكان»: يُرمى ليظهر خطأ + إعادة محاولة،
      // لا نموذج تسجيل دكان جديد لصاحب دكان قائم.
      if (error) throw error;
      // صفان لنفس المالك (تسجيل من جهازين) لا يقفلان «دكاني»:
      // اختيار حتمي بدل maybeSingle الذي يرمي (كونان).
      return pickMyShop((data as Shop[]) ?? []);
    },
  });
  return { user, loading, shop, isOwner: !!user && shop.data?.status === "approved" };
}
