-- v1.5.9 (101 + 102): أعمدة الإغلاق المؤقت ولوحة إعلانات الدكان.
-- temp_closed + رسالة قصيرة + تاريخ عودة إلزامي عند التفعيل؛ عند حلول
-- التاريخ يعود الدكان مفتوحاً تلقائياً من كود العميل (isShopTemporarilyClosed).
-- announcement سطر واحد يُستبدل لا يتراكم.
-- لا بيانات تجريبية. تُطبَّق حياً من SQL Editor قبل أن تعمل الميزة
-- (انظر fix-1.5.9/supabase/market-v1.5.9.sql).
ALTER TABLE public.shops ADD COLUMN IF NOT EXISTS temp_closed boolean NOT NULL DEFAULT false;
ALTER TABLE public.shops ADD COLUMN IF NOT EXISTS closed_message text;
ALTER TABLE public.shops ADD COLUMN IF NOT EXISTS closed_until date;
ALTER TABLE public.shops ADD COLUMN IF NOT EXISTS announcement text;
