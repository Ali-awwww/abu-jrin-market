-- =====================================================================
-- 0013: إحياء حد معدل البلاغات (فريم — اختبار معزول على 0011)
-- =====================================================================
-- 0011 طُبّقت حياً ودالة check_report_insert ليست SECURITY DEFINER،
-- وسياسة قراءة market_reports للإدارة فقط، فعدّ البلاغات داخل
-- المحفّز يخضع لـRLS ويرى المبلّغ صفراً من بلاغاته: البلاغ السادس
-- خلال ساعة يُقبل وحد المعدل (5/ساعة، 20/يوم) ميت عملياً.
-- الإصلاح (مختبر معزولاً عند فريم: 5 قُبلت والسادس رُفض والمزوّر
-- بقي مرفوضاً): SECURITY DEFINER مع SET search_path = public،
-- وحارس auth.uid() IS NULL بدل current_user (داخل SECURITY DEFINER
-- يصبح current_user مالك الدالة فيتجاوز الحارس كل شيء).
-- 0011 في المستودع عُدّلت بنفس الإصلاح للتثبيتات الجديدة؛ هذه
-- الهجرة تصلح القواعد التي طبّقت 0011 القديمة. آمنة لإعادة التطبيق.
-- =====================================================================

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
