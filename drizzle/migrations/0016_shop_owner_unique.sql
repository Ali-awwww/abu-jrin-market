-- =====================================================================
-- 0016: دكان واحد لكل مالك (عيب كونان 2026-12-17)
-- =====================================================================
-- shops بلا قيد فرادة على owner_id وسياسة الإدخال owner_id=auth.uid()
-- فقط، فتسجيل من تبويبين/جهازين يخلق صفين لنفس المالك وكان
-- maybeSingle في التطبيق يرمي فيقفل «دكاني» نهائياً. التطبيق صار
-- يختار صفاً حتمياً ويفحص الوجود قبل التسجيل؛ هذا الترحيل هو
-- الحارس الأخير على الخادم.
-- التنظيف قبل الفهرس: يُبقى لكل مالك الدكان المعتمد أولاً ثم الأقدم
-- (نفس ترتيب pickMyShop في التطبيق)، وتُنقل منتجات وحجوزات وقائمة
-- انتظار وبلاغات وأحداث الدكاكين الزائدة إلى الدكان المُبقى قبل
-- حذفها — لا حذف متسلسل يضيّع منتجات أو حجوزات.
-- ملاحظة تنفيذ: هذا الملف في المستودع فقط؛ تنفيذه على Supabase الحي
-- خطوة منفصلة بيد الإدارة بعد مراجعة المكرر القائم فعلياً (استعلام
-- الفحص في آخر الملف) — لا يُنفَّذ من التطبيق.
-- =====================================================================

-- خريطة: كل دكان زائد ← الدكان المُبقى لمالكه.
CREATE TEMP TABLE shop_dedupe_map ON COMMIT DROP AS
WITH ranked AS (
  SELECT id, owner_id,
         ROW_NUMBER() OVER (
           PARTITION BY owner_id
           ORDER BY (CASE status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END),
                    created_at, id
         ) AS rn,
         FIRST_VALUE(id) OVER (
           PARTITION BY owner_id
           ORDER BY (CASE status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END),
                    created_at, id
         ) AS keep_id
  FROM public.shops
  WHERE owner_id IS NOT NULL
)
SELECT id AS dup_id, keep_id FROM ranked WHERE rn > 1;

-- نقل التابعات إلى الدكان المُبقى (shop_id فقط؛ المنتج نفسه لا يتغير
-- فلا تعارض مع قيود تفرّد قائمة الانتظار/الأحداث).
UPDATE public.products p SET shop_id = m.keep_id
  FROM shop_dedupe_map m WHERE p.shop_id = m.dup_id;
UPDATE public.bookings b SET shop_id = m.keep_id
  FROM shop_dedupe_map m WHERE b.shop_id = m.dup_id;
UPDATE public.product_waitlist w SET shop_id = m.keep_id
  FROM shop_dedupe_map m WHERE w.shop_id = m.dup_id;
UPDATE public.product_events e SET shop_id = m.keep_id
  FROM shop_dedupe_map m WHERE e.shop_id = m.dup_id;
-- البلاغات: بلاغ دكان زائد قد يتعارض مع بلاغ غير محسوم لنفس
-- المبلِّغ على الدكان المُبقى (فهرس تفرّد 0011) — يُنقل ما لا
-- يتعارض ويُحذف المتعارض وحده قبل حذف الدكان.
UPDATE public.market_reports r SET shop_id = m.keep_id
  FROM shop_dedupe_map m
  WHERE r.shop_id = m.dup_id
    AND NOT EXISTS (
      SELECT 1 FROM public.market_reports x
      WHERE x.shop_id = m.keep_id
        AND x.reporter_id = r.reporter_id
        AND x.resolved = false
        AND r.resolved = false
        AND x.product_id IS NOT DISTINCT FROM r.product_id
    );
DELETE FROM public.market_reports r
  USING shop_dedupe_map m WHERE r.shop_id = m.dup_id;

DELETE FROM public.shops s USING shop_dedupe_map m WHERE s.id = m.dup_id;

-- الفهرس الفريد: مالك واحد = دكان واحد. owner_id الفارغ (دكاكين
-- تجريبية/مزروعة) خارج القيد.
CREATE UNIQUE INDEX IF NOT EXISTS shops_owner_id_unique
  ON public.shops (owner_id)
  WHERE owner_id IS NOT NULL;

-- فحص قبل التنفيذ الحي (يُشغَّل يدوياً أولاً لمعرفة حجم المكرر):
--   SELECT owner_id, count(*) FROM public.shops
--   WHERE owner_id IS NOT NULL GROUP BY owner_id HAVING count(*) > 1;
