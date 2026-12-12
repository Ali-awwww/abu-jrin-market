-- =====================================================================
-- 0009: تضييق سياسات RLS على bookings (عيب كونان — تحقق من 0008)
-- =====================================================================
-- العيوب في 0008 (سطرا 39 و49):
--  1) INSERT WITH CHECK (true) لـ anon+authenticated: أي شخص ينشئ حجزاً
--     باسم مستخدم آخر (buyer_id اعتباطي)، وبحالة confirmed/picked_up
--     مباشرة، وبكمية بلا حد (القيد qty>0 فقط)، وبـ shop_id لا يطابق
--     دكان المنتج.
--  2) UPDATE بلا WITH CHECK وبلا قيود انتقال: المشتري يؤكّد حجزه بنفسه
--     (pending→confirmed) أو يعلّمه picked_up/no_show، ويعيد كتابة
--     buyer_id/shop_id/product_id/qty.
-- ملاحظة: قاعدة البيانات الحية قد تحمل أصلاً من ترحيل v1.5.10 (غير
-- موجود في drizzle) WITH CHECK على UPDATE ومحفّز
-- bookings_identity_immutable — هذا الترحيل آمن فوقها: يستبدل السياسات
-- بالاسم نفسه ويضيف محفّز انتقالات مستقلاً، ولا يفترض غيابها.
-- الحالة 'cancelled' (ترحيل v1.5.12) مسموحة عند الإدخال لأن إعادة
-- إدخال حجز يتيم ملغى محلياً (S2 في src/lib/local.ts) تنشئ الصف بها؛
-- confirmed/picked_up/no_show ممنوعة عند الإدخال دائماً.
-- الضيف (anon، buyer_id NULL) يبقى قادراً على الحجز كما في التطبيق.
-- حد الكمية 100 = MAX_BOOKING_QTY في src/lib/market.ts.
-- =====================================================================

-- --- 1) إدخال: النفس فقط، حالة ابتدائية، كمية محدودة، منتج/دكان متطابقان
DROP POLICY IF EXISTS "anyone creates bookings" ON public.bookings;
CREATE POLICY "anyone creates bookings" ON public.bookings
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    -- مسجّل: باسمه هو فقط. ضيف: بلا buyer_id أبداً (لا انتحال).
    (auth.uid() IS NOT NULL AND buyer_id = auth.uid())
    OR (auth.uid() IS NULL AND buyer_id IS NULL)
  )
  -- الشروط التالية تُفرض بمحفّز الإدخال أدناه أيضاً، لأن سياسة واحدة
  -- لا تستطيع فصل شرط الهوية عن بقية الشروط بوضوح؛ انظر المحفّز.
;

-- محفّز إدخال: الحالة الابتدائية + حد الكمية + تطابق المنتج والدكان.
-- (سياسة INSERT وحدها تكفي نظرياً، لكن المحفّز يغطي أيضاً أي مسار
-- إدخال مستقبلي بسياسة أوسع، ورسائله أوضح.)
CREATE OR REPLACE FUNCTION public.check_booking_insert()
RETURNS trigger AS $$
BEGIN
  -- صيانة مباشرة (postgres/service_role) خارج RLS أصلاً؛ الضيف يمرّ
  -- بدور anon والمسجّل بدور authenticated فيخضعان للفحص.
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF NEW.status NOT IN ('pending', 'cancelled') THEN
    RAISE EXCEPTION 'booking must start pending (or cancelled orphan re-insert), not %', NEW.status;
  END IF;
  IF NEW.qty <= 0 OR NEW.qty > 100 THEN
    RAISE EXCEPTION 'booking qty % outside 0 < qty <= 100', NEW.qty;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.products p
    WHERE p.id = NEW.product_id AND p.shop_id = NEW.shop_id
  ) THEN
    RAISE EXCEPTION 'booking shop_id does not match product shop';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS bookings_insert_guard ON public.bookings;
CREATE TRIGGER bookings_insert_guard BEFORE INSERT ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.check_booking_insert();

-- قيد كمية على مستوى الجدول (NOT VALID: لا يفشل على صفوف قديمة
-- مخالفة؛ يُتحقق منه لاحقاً بـ VALIDATE CONSTRAINT بعد تنظيفها).
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_qty_cap;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_qty_cap
  CHECK (qty > 0 AND qty <= 100) NOT VALID;

-- --- 2) تحديث: WITH CHECK مطابقة + انتقالات حسب الدور بمحفّز
-- (WITH CHECK لا ترى OLD، فالانتقالات لا تُفرض إلا بمحفّز.)
DROP POLICY IF EXISTS "buyer and owner update booking status" ON public.bookings;
CREATE POLICY "buyer and owner update booking status" ON public.bookings
  FOR UPDATE TO authenticated
  USING (
    buyer_id = auth.uid() OR
    EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.owner_id = auth.uid()) OR
    public.has_role(auth.uid(), 'admin')
  )
  WITH CHECK (
    buyer_id = auth.uid() OR
    EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.owner_id = auth.uid()) OR
    public.has_role(auth.uid(), 'admin')
  );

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

-- --- 3) منح زائدة من 0008: الضيف لا يقرأ ولا يحدّث، يُدخل فقط
REVOKE SELECT, UPDATE ON public.bookings FROM anon;
GRANT INSERT ON public.bookings TO anon;
GRANT SELECT, INSERT, UPDATE ON public.bookings TO authenticated;
