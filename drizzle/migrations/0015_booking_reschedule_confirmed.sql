-- =====================================================================
-- 0015: إعادة جدولة حجز مؤكَّد (عيب كونان 2026-12-17)
-- =====================================================================
-- التطبيق (bookings.tsx) يعيد جدولة الحجز المؤكَّد بتحديث الموعد مع
-- status='pending' ويحذّر المشتري أن التأكيد يعود «بانتظار التأكيد»،
-- لكن check_booking_update في 0009 لا يسمح للمشتري إلا
-- pending|confirmed→cancelled وconfirmed→picked_up، فيرفع استثناءً
-- على confirmed→pending ويفشل التحديث كله ويعود الموعد السابق.
-- الإصلاح: السماح confirmed→pending للمشتري/الإدارة عند تغيير
-- الموعد فقط (pickup_time/pickup_at مختلفان فعلاً) — لا إرجاع حالة
-- بلا إعادة جدولة، ولا للمالك، ولا من حالة نهائية.
-- ملاحظة تنفيذ: هذا الملف في المستودع فقط؛ تنفيذه على Supabase الحي
-- خطوة منفصلة بيد الإدارة بعد مراجعته (لا يُنفَّذ من التطبيق).
-- =====================================================================

CREATE OR REPLACE FUNCTION public.check_booking_update()
RETURNS trigger AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_buyer boolean;
  v_is_owner boolean;
  v_is_admin boolean;
BEGIN
  -- مسارات الخدمة/الإدارة المباشرة (SQL Editor, service_role) خارج RLS
  -- أصلاً؛ لا نعطّل صيانتها. anon لا سياسة UPDATE له فلا يصل هنا.
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  -- الهوية والكمية ثابتة بعد الإنشاء لأي مستخدم عادي.
  IF NEW.buyer_id IS DISTINCT FROM OLD.buyer_id
     OR NEW.shop_id IS DISTINCT FROM OLD.shop_id
     OR NEW.product_id IS DISTINCT FROM OLD.product_id
     OR NEW.qty IS DISTINCT FROM OLD.qty THEN
    RAISE EXCEPTION 'booking identity/qty are immutable';
  END IF;

  v_is_buyer := OLD.buyer_id = v_uid;
  v_is_owner := EXISTS (
    SELECT 1 FROM public.shops s WHERE s.id = OLD.shop_id AND s.owner_id = v_uid
  );
  v_is_admin := public.has_role(v_uid, 'admin');

  -- إعادة جدولة الموعد: للمشتري (أو الإدارة) والحجز حيّ فقط.
  IF (NEW.pickup_time IS DISTINCT FROM OLD.pickup_time
      OR NEW.pickup_at IS DISTINCT FROM OLD.pickup_at)
     AND NOT ((v_is_buyer OR v_is_admin) AND OLD.status IN ('pending', 'confirmed')) THEN
    RAISE EXCEPTION 'only buyer/admin may reschedule a live booking';
  END IF;

  IF NEW.status = OLD.status THEN
    RETURN NEW; -- تحديث بلا تغيير حالة (إعادة جدولة/دفع متزامن)
  END IF;

  -- إعادة جدولة المؤكَّد (0015): confirmed→pending للمشتري/الإدارة
  -- بشرط تغيير الموعد فعلاً في التحديث نفسه، فيعود الحجز بانتظار
  -- تأكيد صاحب الدكان على الموعد الجديد كما يعد التطبيق.
  IF (v_is_buyer OR v_is_admin)
     AND OLD.status = 'confirmed' AND NEW.status = 'pending'
     AND (NEW.pickup_time IS DISTINCT FROM OLD.pickup_time
          OR NEW.pickup_at IS DISTINCT FROM OLD.pickup_at) THEN
    RETURN NEW;
  END IF;

  -- انتقالات مسموحة حسب الدور (مطابقة أزرار التطبيق):
  --  مالك/إدارة: pending→confirmed, pending|confirmed→cancelled,
  --              confirmed→picked_up, confirmed→no_show
  --  مشتري:      pending|confirmed→cancelled, confirmed→picked_up
  --  لا إحياء من حالة نهائية (picked_up/no_show/cancelled).
  IF (v_is_owner OR v_is_admin) AND (
       (OLD.status = 'pending'   AND NEW.status IN ('confirmed', 'cancelled'))
    OR (OLD.status = 'confirmed' AND NEW.status IN ('picked_up', 'no_show', 'cancelled'))
  ) THEN
    RETURN NEW;
  END IF;
  IF v_is_buyer AND (
       (OLD.status IN ('pending', 'confirmed') AND NEW.status = 'cancelled')
    OR (OLD.status = 'confirmed' AND NEW.status = 'picked_up')
  ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'booking status transition % -> % not allowed for this role',
    OLD.status, NEW.status;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS bookings_update_guard ON public.bookings;
CREATE TRIGGER bookings_update_guard BEFORE UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.check_booking_update();
