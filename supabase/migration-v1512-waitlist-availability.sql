-- =====================================================================
-- سوق قرية أبو جرين — ترحيل v1.5.12: محفّز قائمة الانتظار يحترم
-- مبدّل التوفر is_available (البند 163 — من بحث v1.5.12)
-- =====================================================================
-- يطبّقه الأب حياً من SQL Editor **قبل** النشر — نفس نمط v1.5.10/v1.5.11.
--
-- الخلل: محفّز check_waitlist_only_out_of_stock كان يفحص الكمية
-- فقط (p.stock > 0) فيرفض انضمام منتج نافد بالمبدّل وكميته > 0،
-- بينما العميل يسمح بالانضمام (المنتج نافد فعلاً للمشترين) فيفشل
-- الإدخال خادمياً بصمت مع toast نجاح كاذب «سننبّهك هنا عند عودة
-- التوفر» — والمنتظِر لا يُنبَّه أبداً لأن صفه لم يُنشأ.
--
-- الإصلاح: سطر واحد — المنتج «في المخزون» (فيُرفَض انتظاره) فقط
-- إن كانت كميته > 0 **و** مبدّله مفتوحاً (is_available ليس false).
-- قبل تطبيق ترحيل v1.5.11 كان العمود undefined فيُعامَل كمفتوح،
-- فالشرط الجديد لا يغيّر سلوك ما قبل المبدّل؛ وبعد ترحيل v1.5.11
-- (مطبَّق حياً فعلاً) يقبل انضمام منتج أُغلق بالمبدّل.
--
-- ترتيب التطبيق: بعد ترحيل v1.5.11 (عمود is_available موجود حياً
-- — تحقق منه المراجع المستقل في v1.5.11). آمن لإعادة التطبيق
-- (CREATE OR REPLACE + DROP TRIGGER IF EXISTS)؛ لا يمسّ صفوفاً.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.check_waitlist_only_out_of_stock()
RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.products p
    WHERE p.id = NEW.product_id
      AND p.stock > 0
      AND p.is_available IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'product % is in stock, waitlist is for out-of-stock products only', NEW.product_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS waitlist_only_out_of_stock ON public.product_waitlist;
CREATE TRIGGER waitlist_only_out_of_stock BEFORE INSERT ON public.product_waitlist
FOR EACH ROW EXECUTE FUNCTION public.check_waitlist_only_out_of_stock();
