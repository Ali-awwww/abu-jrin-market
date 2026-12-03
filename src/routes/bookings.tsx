import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { bookingLink, fetchOffers, fetchShops, isShopTemporarilyClosed, PICKUP_TIME_OPTIONS, pickupTimeToMs, rebookError } from "@/lib/market";
import {
  BOOKING_STATUS_LABEL, loadBookings, mergeServerBookingStatuses, updateBookingStatus, upcomingBookingReminders,
  type BookingStatus, type LocalBooking, type ServerBookingRow,
} from "@/lib/local";

export const Route = createFileRoute("/bookings")({
  head: () => ({
    meta: [
      { title: "حجوزاتي — سوق قرية أبو جرين" },
      { name: "description", content: "حجوزاتك للاستلام من دكاكين أبو جرين وحالاتها." },
      { property: "og:title", content: "حجوزاتي في سوق أبو جرين" },
      { property: "og:description", content: "قائمة حجوزاتك وإعادة الحجز بضغطة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BookingsPage,
});

/**
 * «حجوزاتي» (113): سجل حجوزات المشتري مع «أعد الحجز» بضغطة.
 * الحجز يُحفظ محلياً + في جدول bookings ليراه المالك؛ الحالة يحدّثها
 * المالك في «دكاني» بعد تأكيده في واتساب، وتُقرأ حالة الخادم هنا
 * وتُدمج في القائمة المحلية (B1) فيراها المشتري. إعادة حجز منتج نَفِد أو
 * تغيّر سعره أو أُغلق دكانه تُظهر ذلك قبل الإرسال لا بعده.
 */
function BookingsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [list, setList] = useState(() => loadBookings());
  const [rescheduling, setRescheduling] = useState<string | null>(null);
  const [newTime, setNewTime] = useState("اليوم بعد ساعتين");
  const offers = useQuery({ queryKey: ["offers", "all"], queryFn: () => fetchOffers({}) });
  const shops = useQuery({ queryKey: ["shops"], queryFn: fetchShops });
  // B1: حالة الخادم هي مصدر حالة المالك — تُدمج في القائمة المحلية لكل
  // حجز له serverId. عند الخطأ (بلا اتصال) يبقى data غير معرّف فتُعرض
  // القائمة المحلية بصمت دون أي تنبيه خطأ.
  const serverBookings = useQuery({
    queryKey: ["my-bookings", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("bookings")
        .select("id, status, pickup_time, pickup_at")
        .eq("buyer_id", user!.id);
      if (error) throw error;
      return (data ?? []) as ServerBookingRow[];
    },
  });
  const displayList = serverBookings.data ? mergeServerBookingStatuses(list, serverBookings.data) : list;
  // S1: التذكير يُحسب من القائمة المدموجة لا من المحلية وحدها، فيتوقف
  // عن حجز علّمه المالك «تم الاستلام» أو «لم يحضر»، ويتبع وقت الخادم.
  const reminders = upcomingBookingReminders(Date.now(), displayList);

  function refresh() {
    setList(loadBookings());
  }

  async function setStatus(id: string, serverId: string | null | undefined, status: BookingStatus) {
    updateBookingStatus(id, status);
    if (serverId) {
      const { error } = await supabase.from("bookings").update({ status }).eq("id", serverId);
      if (error) toast.error("حُدثت الحالة محلياً فقط — تعذّر تحديثها عند المالك");
      else void qc.invalidateQueries({ queryKey: ["my-bookings"] });
    }
    refresh();
  }

  async function rebook(b: LocalBooking) {
    const offer = (offers.data ?? []).find((o) => o.id === b.productId);
    const shop = (shops.data ?? []).find((s) => s.id === b.shopId);
    // قبل فتح واتساب: الوجود، ثم الإغلاق المؤقت، ثم النفاد، ثم الكمية (D2/D3).
    const err = rebookError(offer, shop, b.qty);
    if (err) {
      toast.error(err);
      return;
    }
    window.open(bookingLink(shop!.phone, offer!.name, offer!.unit, b.qty, b.pickupTime), "_blank", "noopener");
    toast.success("أُعيد إرسال الحجز واتساب — بانتظار تأكيد صاحب الدكان");
  }

  return (
    <main className="space-y-4 px-4 pt-6">
      <h1 className="text-2xl font-extrabold">📋 حجوزاتي</h1>
      {reminders.length > 0 && (
        <p className="rounded-2xl border border-accent bg-card p-3 text-center text-lg font-bold">
          ⏰ تذكير: لديك {reminders.length === 1 ? "حجز" : `${reminders.length} حجوزات`} موعد استلامه خلال ساعتين — {reminders.map((r) => `«${r.productName}» من ${r.shopName}`).join("، ")}
        </p>
      )}
      {displayList.length === 0 && (
        <p className="text-lg text-muted-foreground">لا حجوزات بعد — احجز أي منتج من صفحته وسيظهر هنا مع حالته.</p>
      )}
      <ul className="space-y-3">
        {displayList.map((b) => {
          const offer = (offers.data ?? []).find((o) => o.id === b.productId);
          const gone = offer !== undefined && offer.stock <= 0;
          // زر إعادة الحجز معطَّل أيضاً عند الإغلاق المؤقت (D2) — مثل بطاقة المنتج.
          const shopOf = (shops.data ?? []).find((s) => s.id === b.shopId);
          const shopClosed = shopOf ? isShopTemporarilyClosed(shopOf) : false;
          return (
            <li key={b.id} className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
              <p className="text-lg font-bold">{b.qty} {b.unit} {b.productName} — {b.shopName}</p>
              <p className="text-base text-muted-foreground">الاستلام: {b.pickupTime} · الحالة: {BOOKING_STATUS_LABEL[b.status]}</p>
              {gone && <p className="text-base font-bold text-destructive">المنتج نافد حالياً — أعد الحجز لاحقاً عند عودته.</p>}
              {shopClosed && <p className="text-base font-bold text-destructive">الدكان مغلق مؤقتاً — أعد الحجز عند عودته.</p>}
              {offer && <p className="text-base text-muted-foreground">سعر اليوم: {offer.price_syp.toLocaleString("ar-SY")} ل.س</p>}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={gone || shopClosed} onClick={() => rebook(b)}>↻ أعد الحجز</Button>
                {(b.status === "pending" || b.status === "confirmed") && (
                  <Button size="sm" variant="outline" onClick={() => setRescheduling(rescheduling === b.id ? null : b.id)}>
                    إعادة جدولة
                  </Button>
                )}
                {b.status === "confirmed" && (
                  <Button size="sm" variant="outline" onClick={() => setStatus(b.id, b.serverId, "picked_up")}>تم الاستلام ✓</Button>
                )}
              </div>
              {rescheduling === b.id && (
                <div className="flex gap-2">
                  <select className="flex-1 rounded-xl border border-input bg-background px-3 py-2 text-lg" value={newTime} onChange={(e) => setNewTime(e.target.value)}>
                    {PICKUP_TIME_OPTIONS.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    onClick={() => {
                      // إعادة الجدولة تعيد الحالة إلى «بانتظار التأكيد».
                      // يُحفظ الطابع الزمني الجديد مع التسمية (D1) محلياً وعلى الخادم.
                      // B1: إن كان الحجز مؤكداً من المالك (الحالة المدموجة)،
                      // ننبّه صراحة قبل محو التأكيد — الموعد الجديد يحتاج
                      // تأكيد المالك مجدداً — ثم نتابع كما قبل.
                      if (b.status === "confirmed") {
                        toast.warning("كان هذا الحجز مؤكَّداً — الموعد الجديد يعيده إلى «بانتظار التأكيد» ويحتاج تأكيد المالك مجدداً");
                      }
                      const pickupAt = pickupTimeToMs(newTime);
                      const all = loadBookings().map((x) =>
                        x.id === b.id ? { ...x, pickupTime: newTime, pickupAt: pickupAt ?? null, status: "pending" as BookingStatus } : x,
                      );
                      try {
                        localStorage.setItem("abu-jrin-bookings", JSON.stringify(all));
                      } catch {
                        // تجاهل.
                      }
                      if (b.serverId) {
                        void supabase.from("bookings").update({ pickup_time: newTime, pickup_at: pickupAt ? new Date(pickupAt).toISOString() : null, status: "pending" }).eq("id", b.serverId)
                          .then(
                            () => { void qc.invalidateQueries({ queryKey: ["my-bookings"] }); },
                            () => { /* بلا اتصال: تبقى النسخة المحلية هي المعروضة */ },
                          );
                      }
                      setRescheduling(null);
                      refresh();
                      toast.success("تمت إعادة الجدولة — أرسل رسالة واتساب جديدة للمالك ليؤكدها");
                    }}
                  >
                    حفظ الموعد الجديد
                  </Button>
                </div>
              )}
              <Link to="/product/$productId" params={{ productId: b.productId }} className="block text-center text-base font-bold text-primary">
                عرض المنتج
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="text-center text-sm text-muted-foreground">الحجوزات محفوظة على هذا الجهاز وفي سجل الدكان — الدفع نقداً عند الاستلام فقط.</p>
    </main>
  );
}
