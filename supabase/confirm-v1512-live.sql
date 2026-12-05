-- =====================================================================
-- سوق قرية أبو جرين — تأكيد ترحيلي v1.5.12 حياً (قراءة فقط)
-- =====================================================================
-- يُنفَّذ من SQL Editor بعد تطبيق الترحيلين وقبل النشر.
-- الحدّ الصادق (كما في v1.5.11): SQL Editor يعمل بدور postgres
-- فيتجاوز RLS تماماً — هذه الاستعلامات تثبت وجود القيد والمحفّز
-- والسياسات، لا سلوكها تحت auth.uid() حقيقي. التحقق الحي بـ
-- auth.uid() خطته في BUILD-1.5.12.md (من التطبيق نفسه بعد الترحيل).
-- =====================================================================

-- 1. قيد حالة الحجوزات يشمل 'cancelled' (البند 120).
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.bookings'::regclass AND contype = 'c' AND conname = 'bookings_status_check';
-- المتوقَّع: سطر واحد bookings_status_check يحوي 'cancelled'.

-- 2. الحالات الأربع القديمة ما زالت مسموحة (لا صف يُرفَض بها).
-- (فحص تعريف القيد في 1 يكفي؛ لا إدخال اختباري هنا.)

-- 3. محفّز قائمة الانتظار يفحص is_available (البند 163).
SELECT pg_get_functiondef(oid) AS definition
FROM pg_proc
WHERE proname = 'check_waitlist_only_out_of_stock';
-- المتوقَّع: التعريف يحوي «p.is_available IS DISTINCT FROM false».

-- 4. محفّز قائمة الانتظار موجود على الجدول.
SELECT tgname FROM pg_trigger
WHERE tgrelid = 'public.product_waitlist'::regclass AND NOT tgisinternal;
-- المتوقَّع: waitlist_only_out_of_stock.

-- 5. سياسة تحديث الحجوزات ما زالت للمشتري والمالك (بلا تغيير).
SELECT policyname, cmd, roles::text
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'bookings' AND cmd = 'UPDATE';
-- المتوقَّع: «buyer and owner update booking status» واحدة،
-- roles {authenticated}.

-- 6. محفّز ثبات هوية الحجز ما زال موجوداً (لم يُمسّ).
SELECT tgname FROM pg_trigger
WHERE tgrelid = 'public.bookings'::regclass AND NOT tgisinternal;
-- المتوقَّع: bookings_identity_immutable.

-- 7. عمود is_available ما زال موجوداً (من ترحيل v1.5.11).
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'is_available';
-- المتوقَّع: سطر واحد boolean، NO، true.

-- =====================================================================
-- فحوصات حية بـ auth.uid() حقيقي (معلَّقة — لا تُنفَّذ من Editor):
-- من جلسة supabase-js مسجَّلة (لا من Editor)، حسابا مشترٍ A وB
-- + حساب مالك دكان:
--  1. A يلغي حجزه pending (status='cancelled') → ينجح، والصف
--     يظهر 'ملغى' في «حجوزاتي» وكمخفى من قائمة المالك النشطة.
--  2. مالك الدكان يلغي حجز pending في دكانه → ينجح.
--  3. مشترٍ B يلغي حجز A → يُرفض (0 صفوف / خطأ RLS).
--  4. A يحاول تحديث buyer_id في صف ملغى → يُرفض بالمحفّز.
--  5. A ينضم لقائمة انتظار منتج مغلق بالمبدّل وكميته > 0 → ينجح
--     (قبل ترحيل 163 كان يفشل بصمت)؛ ومنتج متوفر فعلاً → يُرفض.
-- =====================================================================
