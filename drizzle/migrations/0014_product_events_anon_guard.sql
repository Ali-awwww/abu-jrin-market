-- =====================================================================
-- 0014: حارس product_events للضيف (anon) — تثبيت وتقوية
-- =====================================================================
-- العيب: سياسة 0008 الأصلية INSERT WITH CHECK (true) لـ anon+
-- authenticated بلا ربط shop_id بدكان المنتج وبلا حد معدّل، فيضخّم
-- أي ضيف مشاهدات/حفظ/تواصل أي منتج بطلبات API مباشرة وينسبها لأي
-- دكان. 0012 أصلحت ذلك، لكن هذه الهجرة تعيد تثبيت الإصلاح كاملاً
-- بشكل آمن لإعادة التطبيق (idempotent) — إن عادت السياسة القديمة
-- حياً بأي طريق (إعادة نشر Lovable مثلاً) فهذه تعيدها — وتضيف
-- سقفين كانا ناقصين في 0012:
--   * سقف مجهول لكل دكان (60/ساعة): سقف 0012 لكل منتج/نوع وحده
--     يترك المهاجم يوزّع على منتجات الدكان كلها.
--   * سقف مجهول عام (300/ساعة): يحدّ تضخيم السوق كله من مصدر مجهول.
-- قرية صغيرة: الاستعمال الطبيعي بعيد جداً عن هذه السقوف.
-- لا تُطبَّق حياً من هنا؛ جاهزة للتطبيق بعد 0013.
-- =====================================================================

-- هوية الفاعل (من 0012، تُعاد هنا للتثبيت): تُختم من auth.uid()
-- في المحفّز، NULL للضيف. بلا FK عمداً.
ALTER TABLE public.product_events ADD COLUMN IF NOT EXISTS actor_id uuid;
CREATE INDEX IF NOT EXISTS product_events_actor_dedup_idx
  ON public.product_events (product_id, kind, actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS product_events_product_kind_created_idx
  ON public.product_events (product_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS product_events_shop_created_idx
  ON public.product_events (shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS product_events_anon_created_idx
  ON public.product_events (created_at DESC) WHERE actor_id IS NULL;

-- السياسة: إدخال لمنتج ظاهر في دكان معتمد فقط، وبـ shop_id مطابق
-- لدكان المنتج فعلاً، وليس من مالك الدكان نفسه. لا WITH CHECK (true)
-- بعد اليوم — المحفّز أدناه دفاع ثانٍ ويفرض المعدّل.
ALTER TABLE public.product_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anyone records product events" ON public.product_events;
CREATE POLICY "anyone records product events" ON public.product_events
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
        FROM public.products p
        JOIN public.shops s ON s.id = p.shop_id
       WHERE p.id = product_id
         AND p.shop_id = shop_id
         AND p.visible
         AND s.status = 'approved'
         AND (auth.uid() IS NULL OR s.owner_id IS DISTINCT FROM auth.uid())
    )
  );

-- SECURITY DEFINER: عدّ الأحداث السابقة يجب أن يرى صفوفاً لا تسمح
-- RLS للفاعل بقراءتها، وإلا كان حد المعدّل أعمى. مسار الخدمة
-- يُميَّز بـ auth.role() لا current_user (مالك الدالة داخل DEFINER).
CREATE OR REPLACE FUNCTION public.check_product_event_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_shop_id uuid;
  v_owner_id uuid;
  v_count int;
BEGIN
  -- صيانة مباشرة (SQL Editor/service_role) خارج الفحص؛ الضيف anon
  -- والمسجّل authenticated عبر PostgREST يخضعان له.
  IF coalesce(auth.role(), '') NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- الخادم يختم كل قابل للتزوير: المعرّف والوقت والفاعل والدكان.
  NEW.id := gen_random_uuid();
  NEW.created_at := now();
  NEW.actor_id := auth.uid();

  SELECT p.shop_id, s.owner_id INTO v_shop_id, v_owner_id
    FROM public.products p
    JOIN public.shops s ON s.id = p.shop_id
   WHERE p.id = NEW.product_id AND p.visible AND s.status = 'approved';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'product event for unknown or non-public product';
  END IF;
  -- shop_id من المنتج نفسه؛ قيمة العميل تُتجاهل فلا نسبة لدكان آخر.
  NEW.shop_id := v_shop_id;
  IF NEW.actor_id IS NOT NULL AND v_owner_id = NEW.actor_id THEN
    RAISE EXCEPTION 'shop owner cannot record events on own products';
  END IF;

  -- تسلسل فحص-ثم-إدخال حتى لا يمرّ طلبان متزامنان من السقوف معاً.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      NEW.product_id::text || ':' || NEW.kind || ':' ||
      coalesce(NEW.actor_id::text, 'anon'), 0));

  IF NEW.actor_id IS NOT NULL THEN
    -- مسجّل: حدث واحد لكل منتج/نوع كل 24 ساعة، وسقف 60/ساعة للحساب.
    IF EXISTS (
      SELECT 1 FROM public.product_events e
       WHERE e.product_id = NEW.product_id AND e.kind = NEW.kind
         AND e.actor_id = NEW.actor_id
         AND e.created_at > now() - interval '24 hours'
    ) THEN
      RAISE EXCEPTION 'duplicate product event within 24 hours';
    END IF;
    SELECT count(*) INTO v_count
      FROM public.product_events e
     WHERE e.actor_id = NEW.actor_id
       AND e.created_at > now() - interval '1 hour';
    IF v_count >= 60 THEN
      RAISE EXCEPTION 'product event rate limit exceeded (60/hour)';
    END IF;
  ELSE
    -- ضيف بلا هوية: ثلاثة سقوف متداخلة.
    -- 1) لكل منتج/نوع: 10/ساعة.
    SELECT count(*) INTO v_count
      FROM public.product_events e
     WHERE e.product_id = NEW.product_id AND e.kind = NEW.kind
       AND e.actor_id IS NULL
       AND e.created_at > now() - interval '1 hour';
    IF v_count >= 10 THEN
      RAISE EXCEPTION 'anonymous product event cap exceeded (10/hour/product)';
    END IF;
    -- 2) لكل دكان: 60/ساعة (لا توزيع على منتجات الدكان).
    SELECT count(*) INTO v_count
      FROM public.product_events e
     WHERE e.shop_id = NEW.shop_id
       AND e.actor_id IS NULL
       AND e.created_at > now() - interval '1 hour';
    IF v_count >= 60 THEN
      RAISE EXCEPTION 'anonymous product event cap exceeded (60/hour/shop)';
    END IF;
    -- 3) عام: 300/ساعة (لا تضخيم للسوق كله من مصدر مجهول).
    SELECT count(*) INTO v_count
      FROM public.product_events e
     WHERE e.actor_id IS NULL
       AND e.created_at > now() - interval '1 hour';
    IF v_count >= 300 THEN
      RAISE EXCEPTION 'anonymous product event cap exceeded (300/hour/global)';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS product_events_insert_guard ON public.product_events;
CREATE TRIGGER product_events_insert_guard BEFORE INSERT ON public.product_events
FOR EACH ROW EXECUTE FUNCTION public.check_product_event_insert();

-- منح دنيا: الضيف يُدخل فقط (لا يقرأ)، ولا أحد يعدّل/يحذف حدثاً.
REVOKE SELECT, UPDATE, DELETE ON public.product_events FROM anon;
REVOKE UPDATE, DELETE ON public.product_events FROM authenticated;
GRANT INSERT ON public.product_events TO anon;
GRANT SELECT, INSERT ON public.product_events TO authenticated;

-- =====================================================================
-- تحقق بعد التطبيق (يدوي):
--   SELECT polname, pg_get_expr(polwithcheck, polrelid)
--     FROM pg_policy WHERE polrelid = 'public.product_events'::regclass;
--   -- يجب ألا يظهر WITH CHECK (true) لأي سياسة إدخال.
-- إحصائيات مضخَّمة قديمة لا تُحذف هنا؛ راجعها:
--   SELECT product_id, kind, count(*) FROM public.product_events
--   GROUP BY 1,2 ORDER BY 3 DESC LIMIT 20;
-- =====================================================================
