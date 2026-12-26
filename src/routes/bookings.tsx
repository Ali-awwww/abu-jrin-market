import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CancelBookingButton } from "@/components/market/CancelBookingButton";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { availablePickupOptions, bookingLink, fetchOffers, fetchProduct, fetchShops, isProductExpired, isRebookGone, isShopTemporarilyClosed, pickupTimeToMs, rebookError } from "@/lib/market";
import {
  applyLocalReschedule, applyLocalStatus, applyOptimisticReschedule, applyOptimisticStatus, BOOKING_STATUS_LABEL, insertBookingRowOnServer, loadBookings, mergeServerBookingStatuses, newRebookBooking, persistBookings, restoreLocalBooking, restoreServerBookingRow, retryOrphanBookings, saveBooking, upcomingBookingReminders,
  type BookingStatus, type LocalBooking, type ServerBookingRow,
} from "@/lib/local";

/** وقت إعادة الجدولة الافتراضي حين لا يكون وقت الحجز الحالي ضمن الخيارات. */
export const DEFAULT_RESCHEDULE_TIME = "اليوم بعد ساعتين";

/**
 * قيمة قائمة إعادة الجدولة عند فتح نموذج حجز: وقته الحالي إن كان ضمن
 * الخيارات المتاحة، وإلا الافتراضي — فلا ينتقل اختيار حجز إلى آخر
 * عبر الحالة المشتركة.
 */
export function initialRescheduleTime(
  currentPickupTime: string,
  options: readonly string[] = availablePickupOptions(),
): string {
  if (options.includes(currentPickupTime)) return currentPickupTime;
  return options.includes(DEFAULT_RESCHEDULE_TIME) ? DEFAULT_RESCHEDULE_TIME : (options[0] ?? DEFAULT_RESCHEDULE_TIME);
}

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
  const [newTime, setNewTime] = useState(DEFAULT_RESCHEDULE_TIME);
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
        .select("id, status, pickup_time, pickup_at, client_key, product_id, shop_id, buyer_id, qty")
        .eq("buyer_id", user!.id);
      if (error) throw error;
      return (data ?? []) as ServerBookingRow[];
    },
  });
  // S2: عند فتح «حجوزاتي» — مرة واحدة لكل زيارة — تُطابَق الحجوزات
  // اليتيمة (بلا serverId) بصفوف الخادم عبر client_key (وإرشادياً
  // لليتيم القديم بلا clientKey: صف بـ client_key NULL مطابق
  // ومرشح وحيد)، ثم يُعاد إدخال الباقين بإدخال عادي — تعارض 23505
  // على client_key يعني «الصف موجود» فيُختم بمعرّفه بلا كتابة فوقه
  // أبداً، فلا يتكرر صف ولا تُرجَع حالة مؤكدة إلى pending.
  // للمشتري المسجّل ننتظر جلب الخادم أولاً لتعمل المطابقة؛ للضيف
  // (بلا استعلام خادم) تُعاد الإدخالات مباشرة.
  const s2DoneRef = useRef(false);
  useEffect(() => {
    if (s2DoneRef.current) return;
    const rows = serverBookings.data;
    if (user && !rows) return;
    s2DoneRef.current = true;
    void (async () => {
      let current = loadBookings();
      if (rows) {
        const merged = mergeServerBookingStatuses(current, rows, user?.id ?? null);
        if (merged.some((b, i) => !!b.serverId && b.serverId !== current[i]?.serverId)) {
          persistBookings(merged);
          current = merged;
          setList(merged);
        }
      }
      const { list: next, succeeded } = await retryOrphanBookings(current, user?.id ?? null, async (row) => {
        if (user) {
          // إدخال عادي (لا upsert): تعارض UNIQUE على client_key
          // (23505) يعني الصف موجود أصلاً — نجلبه لنختم بمعرّفه،
          // ولا نكتب فوقه شيئاً أبداً (حالة confirmed تبقى confirmed).
          const { data, error } = await supabase
            .from("bookings")
            .insert(row)
            .select("id")
            .maybeSingle();
          if (!error) {
            const id = (data?.id as string | undefined) ?? null;
            return id ? { serverId: id } : null;
          }
          if ((error as { code?: string }).code !== "23505") {
            console.warn("تعذّرت إعادة إدخال حجز يتيم على الخادم:", error.message);
            return null;
          }
          const { data: existing } = await supabase
            .from("bookings")
            .select("id")
            .eq("client_key", row.client_key)
            .maybeSingle();
          const existingId = (existing?.id as string | undefined) ?? null;
          return existingId ? { serverId: existingId } : null;
        }
        // ضيف: الإدخال بلا RETURNING — سياسة القراءة لا تغطي صفوف
        // الضيوف، فـ .select("id") يُسقط الإدخال كله بخرق RLS والصف
        // لا يُنشأ أبداً (عيب v1.5.9 الصامت نفسه). بلا select ينجح
        // الإدخال ويُعلَّم synced دون معرّف. وتعرض 23505 يعني الصف
        // موجود أصلاً فيُعلَّم synced بلا كتابة فوقه.
        const { error } = await supabase.from("bookings").insert(row);
        if (!error) return { synced: true };
        if ((error as { code?: string }).code === "23505") return { alreadyExists: true };
        console.warn("تعذّرت إعادة إدخال حجز يتيم على الخادم:", error.message);
        return null;
      });
      if (succeeded > 0) {
        persistBookings(next);
        setList(next);
        void qc.invalidateQueries({ queryKey: ["my-bookings"] });
      }
      // (C v1.5.11 — البند 116): تغييرات محلية معلَّقة على حجوزات
      // خُتمت بمعرّف خادم (موعد أُعيدت جدولته / حالة عُلّمت بلا
      // serverId فلم تصل الخادم): تُدفع قيمها المحلية إلى صف
      // الخادم الآن بعد أن صار معرّفه معروفاً، وإلا بقي المالك
      // على القيم القديمة بينما يرى المشتري الجديدة. أفضل جهد:
      // فشل الدفع لا يرمي ولا يمنع شيئاً — العلامتان تبقيان في
      // المخزن فيُعاد الدفع في الزيارة التالية، والدمج يحفظ القيم
      // المحلية في العرض حتى ذلك الحين. ختمٌ بإعادة إدخال لا
      // يحتاج دفعاً (صفه أُنشئ بالقيم الجديدة أصلاً — فلا يظهر
      // في صفوف الجلب السابقة)، والضيف بلا صفوف خادم أصلاً.
      if (rows) {
        for (const b of next) {
          if (!b.serverId) continue;
          const row = rows.find((r) => r.id === b.serverId);
          if (!row) continue;
          const timePending =
            b.originalPickupTime != null &&
            // (O1 — v1.5.12): وقت الصف NULL يُعامَل كقديم أيضاً —
            // صف بلا وقت لا يمكن أن يكون أحدث من التغيير المحلي،
            // فيُدفع الموعد الجديد إليه بدل أن يبقى معلَّقاً للأبد.
            (row.pickup_time == null || row.pickup_time === b.originalPickupTime) &&
            b.pickupTime !== row.pickup_time;
          if (!timePending && !b.statusUnsynced) continue;
          const serverId = b.serverId;
          const bookingId = b.id;
          const patch: { pickup_time?: string; pickup_at?: string | null; status: BookingStatus } = {
            status: b.status,
          };
          if (timePending) {
            patch.pickup_time = b.pickupTime;
            patch.pickup_at =
              typeof b.pickupAt === "number" ? new Date(b.pickupAt).toISOString() : null;
          }
          void (async () => {
            const { data, error } = await supabase.from("bookings").update(patch).eq("id", serverId).select("id");
            // صفر صفوف = لم يُحدَّث شيء: يبقى معلَّقاً (كونان 2026-12-21).
            if (error || !data?.length) return;
            const cleared = loadBookings().map((x) => {
              if (x.id !== bookingId) return x;
              const y = { ...x };
              delete y.originalPickupTime;
              delete y.statusUnsynced;
              return y;
            });
            persistBookings(cleared);
            setList(cleared);
            void qc.invalidateQueries({ queryKey: ["my-bookings"] });
          })();
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverBookings.data, user?.id]);
  const displayList = serverBookings.data ? mergeServerBookingStatuses(list, serverBookings.data, user?.id ?? null) : list;
  // S1: التذكير يُحسب من القائمة المدموجة لا من المحلية وحدها، فيتوقف
  // عن حجز علّمه المالك «تم الاستلام» أو «لم يحضر»، ويتبع وقت الخادم.
  const reminders = upcomingBookingReminders(Date.now(), displayList);

  function refresh() {
    setList(loadBookings());
  }

  async function setStatus(id: string, serverId: string | null | undefined, status: BookingStatus) {
    // O1 (جولة الإصلاح): لقطة للقائمة المحلية قبل الكتابة المتفائلة،
    // تُستعاد عند فشل الخادم — فلا تبقى حالة محلية كاذبة بعد إعادة
    // تحميل بلا اتصال. التنبيه عند الفشل صادق: الحالة السابقة بقيت.
    const prevLocal = loadBookings();
    persistBookings(applyLocalStatus(prevLocal, id, status));
    if (serverId) {
      // O1: تحديث متفائل لذاكرة الاستعلام — تظهر الحالة فوراً في
      // العرض (المدموج من الخادم) بدل انتظار إعادة الجلب؛ وعند فشل
      // الخادم تُستعاد الذاكرة السابقة فيعود العرض لحقيقة الخادم.
      const key = ["my-bookings", user?.id] as const;
      const prev = qc.getQueryData<ServerBookingRow[]>(key);
      if (prev) qc.setQueryData(key, applyOptimisticStatus(prev, serverId, status));
      const { data, error } = await supabase.from("bookings").update({ status }).eq("id", serverId).select("id");
      if (error || !data?.length) {
        // استعادة الحجز المستهدف فقط لا القائمة كلها من لقطة قديمة
        // (كونان 2026-12-16): تغيير متزامن آخر لا يُمحى.
        persistBookings(restoreLocalBooking(loadBookings(), prevLocal, id));
        if (prev) qc.setQueryData(key, restoreServerBookingRow(qc.getQueryData<ServerBookingRow[]>(key) ?? prev, prev, serverId));
        toast.error("تعذّر تحديث الحالة عند المالك — بقيت الحالة السابقة");
      } else void qc.invalidateQueries({ queryKey: ["my-bookings"] });
    }
    refresh();
  }

  async function rebook(b: LocalBooking) {
    const shop = (shops.data ?? []).find((s) => s.id === b.shopId);
    // (119 — v1.5.12): مخزون طازج قبل إنشاء حجز جديد — نعيد جلب
    // المنتج؛ عند الفشل (بلا اتصال) يُعتمد العرض المخزّن كما قبل،
    // وعند غياب المنتج أصلاً (أُزيل/أُخفي) يُرفض برسالة عامة أدناه.
    // منتج منتهٍ مصفّى من fetchOffers فلا يصل كعرض — عند غيابه
    // نميّز «منتهٍ» عن «غير متاح» في الرسالة عبر الجلب الطازج.
    let offer = (offers.data ?? []).find((o) => o.id === b.productId);
    let expired = false;
    try {
      const fresh = await fetchProduct(b.productId);
      if (fresh) {
        offer = fresh;
        expired = isProductExpired(fresh);
      } else {
        offer = undefined;
      }
    } catch {
      // بلا اتصال: يُعتمد العرض المخزّن؛ والمنتهي بلا عرض يُرفض
      // برسالة عامة (كان التمييز يتطلب اتصالاً أيضاً).
    }
    // قبل فتح واتساب: الوجود، ثم النفاد، ثم الإغلاق المؤقت، ثم الكمية (D2/D3).
    const err = rebookError(offer, shop, b.qty, expired);
    if (err) {
      toast.error(err);
      return;
    }
    // (118 — v1.5.12): إعادة الحجز تنشئ حجزاً جديداً عبر المسار
    // المسجَّل نفسه (saveBooking + إدخال خادم بمفتاح عدم تكرار
    // جديد — انظر insertBookingRowOnServer) ثم تفتح واتساب؛ فشل
    // الإدخال لا يمنع واتساب — الحجز الجديد يتيم وتُعاد محاولته
    // عند فتح «حجوزاتي» (S2) بمفتاحه فلا يتكرر. نقرة ثانية على
    // «أعد الحجز» تنشئ حجزاً ثانياً مستقلاً — كما الحجز مرتين من
    // صفحة المنتج — ولكل منهما مفتاحه فلا يندمجان أبداً.
    const local = saveBooking(newRebookBooking(b));
    refresh();
    void (async () => {
      const outcome = await insertBookingRowOnServer(local, user?.id ?? null);
      if (!outcome) return;
      const patch = "serverId" in outcome ? { serverId: outcome.serverId } : { serverSynced: true };
      const next = loadBookings().map((x) => (x.id === local.id ? { ...x, ...patch } : x));
      persistBookings(next);
      setList(next);
    })();
    window.open(bookingLink(shop!.phone, offer!.name, offer!.unit, b.qty, local.pickupTime), "_blank", "noopener");
    toast.success(`تم حفظ الحجز الجديد في «حجوزاتي» — الاستلام: ${local.pickupTime} — أرسل رسالة واتساب ليؤكده صاحب الدكان`);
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
          // (N1 — v1.5.12): النافد = مبدّل التوفر مغلق أو الكمية صفر —
          // كان `offer.stock <= 0` وحده يُبقي زر إعادة الحجز مفعّلاً
          // لمنتج أطفأ صاحبه زر «متوفر» مع مخزون > 0.
          const gone = isRebookGone(offer);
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
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (rescheduling === b.id) {
                        setRescheduling(null);
                      } else {
                        // تهيئة من وقت هذا الحجز نفسه عند كل فتح.
                        setNewTime(initialRescheduleTime(b.pickupTime));
                        setRescheduling(b.id);
                      }
                    }}
                  >
                    إعادة جدولة
                  </Button>
                )}
                {b.status === "confirmed" && (
                  <Button size="sm" variant="outline" onClick={() => setStatus(b.id, b.serverId, "picked_up")}>تم الاستلام ✓</Button>
                )}
                {/* (F4 — v1.5.13): الإلغاء بحوار تأكيد — نقرة واحدة بلا تأكيد
                    كانت تلغي حجزاً مؤكداً. */}
                {(b.status === "pending" || b.status === "confirmed") && (
                  <CancelBookingButton
                    onConfirm={() => setStatus(b.id, b.serverId, "cancelled")}
                    productName={b.productName}
                    qty={b.qty}
                    unit={b.unit}
                    pickupTime={b.pickupTime}
                  />
                )}
              </div>
              {rescheduling === b.id && (
                <div className="flex gap-2">
                  <select className="flex-1 rounded-xl border border-input bg-background px-3 py-2 text-lg" value={newTime} onChange={(e) => setNewTime(e.target.value)}>
                    {availablePickupOptions().map((t) => (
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
                      // O1 (جولة الإصلاح): لقطة للقائمة المحلية قبل
                      // الكتابة المتفائلة، تُستعاد عند فشل الخادم —
                      // فلا يبقى موعد محلي كاذب بعد إعادة تحميل بلا
                      // اتصال. وتنبيه النجاح مؤجَّل حتى نجاح الخادم
                      // فعلاً (أو فوراً لحجز بلا serverId: المحلي
                      // هو الحقيقة الوحيدة فيه).
                      const prevLocal = loadBookings();
                      persistBookings(applyLocalReschedule(prevLocal, b.id, newTime, pickupAt ?? null));
                      if (b.serverId) {
                        // O1: تحديث متفائل لذاكرة الاستعلام بالموعد الجديد
                        // + «بانتظار التأكيد»؛ وعند فشل الخادم تُستعاد
                        // الذاكرة السابقة فيعود العرض لحقيقة الخادم.
                        const key = ["my-bookings", user?.id] as const;
                        const serverId = b.serverId;
                        const prevRows = qc.getQueryData<ServerBookingRow[]>(key);
                        if (prevRows)
                          qc.setQueryData(
                            key,
                            applyOptimisticReschedule(prevRows, b.serverId, newTime, pickupAt ? new Date(pickupAt).toISOString() : null),
                          );
                        // supabase-js يحلّ الوعد بـ { error } ولا يرفضه عند
                        // خطأ الخادم/RLS، ففحص error في قيمة الحلّ إلزامي —
                        // بدونه كانت إعادة جدولة مرفوضة خادمياً (حجز مؤكَّد
                        // قبل إصلاح 0012) تُعلَن ناجحة ويبقى موعد محلي كاذب.
                        void supabase.from("bookings").update({ pickup_time: newTime, pickup_at: pickupAt ? new Date(pickupAt).toISOString() : null, status: "pending" }).eq("id", b.serverId).select("id")
                          .then(
                            ({ data, error }) => {
                              if (error || !data?.length) {
                                persistBookings(restoreLocalBooking(loadBookings(), prevLocal, b.id));
                                if (prevRows) qc.setQueryData(key, restoreServerBookingRow(qc.getQueryData<ServerBookingRow[]>(key) ?? prevRows, prevRows, serverId));
                                toast.error("تعذّر تحديث الموعد عند المالك — بقي الموعد السابق");
                                refresh();
                                return;
                              }
                              void qc.invalidateQueries({ queryKey: ["my-bookings"] });
                              toast.success("تمت إعادة الجدولة — أرسل رسالة واتساب جديدة للمالك ليؤكدها");
                            },
                            () => {
                              persistBookings(restoreLocalBooking(loadBookings(), prevLocal, b.id));
                              if (prevRows) qc.setQueryData(key, restoreServerBookingRow(qc.getQueryData<ServerBookingRow[]>(key) ?? prevRows, prevRows, serverId));
                              toast.error("تعذّر تحديث الموعد عند المالك — بقي الموعد السابق");
                              refresh();
                            },
                          );
                      } else {
                        toast.success("تمت إعادة الجدولة — أرسل رسالة واتساب جديدة للمالك ليؤكدها");
                      }
                      setRescheduling(null);
                      refresh();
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
