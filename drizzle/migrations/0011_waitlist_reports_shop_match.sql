-- =====================================================================
-- 0011: تطابق shop_id مع دكان المنتج في الانتظار والبلاغات (كونان)
-- =====================================================================
-- العيب في 0008: سياستا الإدخال تتحققان فقط من buyer_id/reporter_id
-- = auth.uid()، ولا تربطان shop_id بدكان المنتج فعلياً. أي حساب مسجّل
-- يستطيع عبر API إدخال صف انتظار لمنتج نافد بـ shop_id لدكان آخر
-- فيتضخم عدّاد الانتظار عند مالك لا علاقة له (سياسة القراءة تعتمد
-- shop_id)، وبلاغاً بـ product_id من دكان وshop_id من دكان آخر فيصل
-- الإدارة منسوباً خطأً، والبلاغات بلا قيد تفرّد أو حد فتتكرر بلا سقف
-- وتُغرق قائمة الإدارة.
-- الإصلاح: WITH CHECK يطابق shop_id = products.shop_id عند وجود
-- product_id (+ محفّز حارس كدفاع ثانٍ على نمط 0009)، وقيد تفرّد
-- للبلاغ غير المحسوم، وحد معدّل للبلاغات.
-- بلاغ الدكان (product_id NULL من صفحة الدكان) يبقى مسموحاً.
-- ملاحظة قبل التطبيق: إن وُجدت بلاغات مكررة غير محسومة من المبلّغ
-- نفسه على المنتج/الدكان نفسه سيفشل إنشاء فهرس التفرّد؛ نظّفها أولاً:
--   SELECT reporter_id, product_id, shop_id, count(*) FROM public.market_reports
--   WHERE NOT resolved GROUP BY 1,2,3 HAVING count(*) > 1;
-- =====================================================================

-- --- 1) قائمة الانتظار: shop_id = دكان المنتج
DROP POLICY IF EXISTS "buyer joins waitlist" ON public.product_waitlist;
CREATE POLICY "buyer joins waitlist" ON public.product_waitlist
  FOR INSERT TO authenticated
  WITH CHECK (
    buyer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_id AND p.shop_id = shop_id
    )
  );

CREATE OR REPLACE FUNCTION public.check_waitlist_shop_match()
RETURNS trigger AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.products p
    WHERE p.id = NEW.product_id AND p.shop_id = NEW.shop_id
  ) THEN
    RAISE EXCEPTION 'waitlist shop_id does not match product shop';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS waitlist_shop_match_guard ON public.product_waitlist;
CREATE TRIGGER waitlist_shop_match_guard BEFORE INSERT ON public.product_waitlist
FOR EACH ROW EXECUTE FUNCTION public.check_waitlist_shop_match();
-- التفرّد موجود أصلاً: UNIQUE (product_id, buyer_id) في 0008.

-- --- 2) البلاغات: تطابق عند وجود منتج + تفرّد + حد معدّل
DROP POLICY IF EXISTS "registered users report" ON public.market_reports;
CREATE POLICY "registered users report" ON public.market_reports
  FOR INSERT TO authenticated
  WITH CHECK (
    reporter_id = auth.uid()
    AND resolved = false
    AND char_length(reason) BETWEEN 1 AND 500
    AND (
      product_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.products p
        WHERE p.id = product_id AND p.shop_id = shop_id
      )
    )
  );

-- بلاغ واحد غير محسوم لكل مبلّغ على المنتج نفسه / الدكان نفسه.
CREATE UNIQUE INDEX IF NOT EXISTS market_reports_one_open_per_product
  ON public.market_reports (reporter_id, product_id)
  WHERE product_id IS NOT NULL AND NOT resolved;
CREATE UNIQUE INDEX IF NOT EXISTS market_reports_one_open_per_shop
  ON public.market_reports (reporter_id, shop_id)
  WHERE product_id IS NULL AND NOT resolved;
CREATE INDEX IF NOT EXISTS market_reports_reporter_created_idx
  ON public.market_reports (reporter_id, created_at DESC);

-- حد معدّل + حارس تطابق (دفاع ثانٍ): 5 بلاغات/ساعة و20/يوم لكل مبلّغ.
-- SECURITY DEFINER + search_path: سياسة قراءة market_reports للإدارة
-- فقط، فبدونها يخضع عدّ البلاغات داخل المحفّز لـRLS ويرى المبلّغ
-- صفراً من بلاغاته فيموت حد المعدل (أثبته فريم باختبار معزول).
-- الحارس auth.uid() IS NULL لا current_user: داخل SECURITY DEFINER
-- يصبح current_user مالك الدالة فيتجاوز الحارس كل شيء.
CREATE OR REPLACE FUNCTION public.check_report_insert()
RETURNS trigger
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hour int;
  v_day int;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.product_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.products p
    WHERE p.id = NEW.product_id AND p.shop_id = NEW.shop_id
  ) THEN
    RAISE EXCEPTION 'report shop_id does not match product shop';
  END IF;
  SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour'),
         count(*)
    INTO v_hour, v_day
    FROM public.market_reports
   WHERE reporter_id = NEW.reporter_id
     AND created_at > now() - interval '1 day';
  IF v_hour >= 5 OR v_day >= 20 THEN
    RAISE EXCEPTION 'report rate limit exceeded (5/hour, 20/day)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS market_reports_insert_guard ON public.market_reports;
CREATE TRIGGER market_reports_insert_guard BEFORE INSERT ON public.market_reports
FOR EACH ROW EXECUTE FUNCTION public.check_report_insert();

-- --- 3) تحديث البلاغ: الإدارة فقط، وresolved وحده يتغير
DROP POLICY IF EXISTS "admin resolves reports" ON public.market_reports;
CREATE POLICY "admin resolves reports" ON public.market_reports
  FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.check_report_update()
RETURNS trigger AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.reporter_id IS DISTINCT FROM OLD.reporter_id
     OR NEW.shop_id IS DISTINCT FROM OLD.shop_id
     OR NEW.product_id IS DISTINCT FROM OLD.product_id
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'report identity is immutable; only resolved may change';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS market_reports_update_guard ON public.market_reports;
CREATE TRIGGER market_reports_update_guard BEFORE UPDATE ON public.market_reports
FOR EACH ROW EXECUTE FUNCTION public.check_report_update();
