-- v1.5.9 (108 الحالة فقط + 109 + 93 + 103 + 100 + 111 + 91):
-- الوحدة والكمية مبنيتان أصلاً (unit/stock) فلا عمود لهما هنا.
-- condition: جديد/مستعمل (افتراضي جديد). expiry_date: اختياري للغذاء.
-- old_price_syp: لا يُكتب يدوياً أبداً — يملؤه العميل تلقائياً من السعر
-- السابق عند تخفيض السعر فقط (قيد البند 93).
-- bookings: دورة تأكيد الحجز — يراها المشتري والمالك.
-- product_waitlist: قائمة انتظار عودة التوفر — يرى المالك العدد فقط.
-- market_reports: بلاغات أهل القرية — للإدارة فقط.
-- product_events: إحصائيات المالك (3 أرقام: مشاهدة/حفظ/تواصل).
-- لا بيانات تجريبية. تُطبَّق حياً من SQL Editor قبل أن تعمل الميزات
-- (انظر fix-1.5.9/supabase/market-v1.5.9.sql).
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS condition text NOT NULL DEFAULT 'new';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS expiry_date date;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS old_price_syp numeric;

CREATE TABLE IF NOT EXISTS public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  buyer_id uuid,
  product_name text NOT NULL,
  -- pickup_at (جولة إصلاح QA، D1): طابع زمني حقيقي لوقت الاستلام
  -- بجانب التسمية العربية pickup_time — التسمية وحدها لا تُحلَّل
  -- إلى تاريخ فلا يعمل تذكير «قبل الاستلام بساعتين».
  -- qty > 0 (جولة إصلاح QA، D3): قيد قاعدة بيانات، لا العميل وحده.
  qty numeric NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit text NOT NULL DEFAULT 'قطعة',
  pickup_time text NOT NULL,
  pickup_at timestamptz,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'picked_up', 'no_show')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bookings_shop_id_idx ON public.bookings (shop_id);
CREATE INDEX IF NOT EXISTS bookings_buyer_id_idx ON public.bookings (buyer_id);
GRANT SELECT, INSERT, UPDATE ON public.bookings TO anon, authenticated;
GRANT ALL ON public.bookings TO service_role;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anyone creates bookings" ON public.bookings;
CREATE POLICY "anyone creates bookings" ON public.bookings FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "buyer reads own bookings" ON public.bookings;
CREATE POLICY "buyer reads own bookings" ON public.bookings FOR SELECT TO authenticated USING (buyer_id = auth.uid());
DROP POLICY IF EXISTS "shop owner reads shop bookings" ON public.bookings;
CREATE POLICY "shop owner reads shop bookings" ON public.bookings FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.owner_id = auth.uid())
);
DROP POLICY IF EXISTS "admin reads bookings" ON public.bookings;
CREATE POLICY "admin reads bookings" ON public.bookings FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "buyer and owner update booking status" ON public.bookings;
CREATE POLICY "buyer and owner update booking status" ON public.bookings FOR UPDATE TO authenticated USING (
  buyer_id = auth.uid() OR
  EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.owner_id = auth.uid()) OR
  public.has_role(auth.uid(), 'admin')
);

CREATE TABLE IF NOT EXISTS public.product_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, buyer_id)
);
CREATE INDEX IF NOT EXISTS product_waitlist_shop_id_idx ON public.product_waitlist (shop_id);
GRANT SELECT, INSERT, DELETE ON public.product_waitlist TO authenticated;
GRANT ALL ON public.product_waitlist TO service_role;
ALTER TABLE public.product_waitlist ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "buyer joins waitlist" ON public.product_waitlist;
CREATE POLICY "buyer joins waitlist" ON public.product_waitlist FOR INSERT TO authenticated WITH CHECK (buyer_id = auth.uid());
DROP POLICY IF EXISTS "buyer leaves waitlist" ON public.product_waitlist;
CREATE POLICY "buyer leaves waitlist" ON public.product_waitlist FOR DELETE TO authenticated USING (buyer_id = auth.uid());
DROP POLICY IF EXISTS "shop owner reads waitlist counts" ON public.product_waitlist;
CREATE POLICY "shop owner reads waitlist counts" ON public.product_waitlist FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.owner_id = auth.uid()) OR
  public.has_role(auth.uid(), 'admin')
);

-- قائمة الانتظار لمنتج نافد فقط (جولة إصلاح QA، D3): انتظار منتج
-- متوفر مرفوض في قاعدة البيانات نفسها، لا في العميل وحده — القيد
-- CHECK لا يستطيع قراءة جدول آخر، فالمحفّز هو الأداة الصحيحة.
CREATE OR REPLACE FUNCTION public.check_waitlist_only_out_of_stock()
RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.products p WHERE p.id = NEW.product_id AND p.stock > 0) THEN
    RAISE EXCEPTION 'product % is in stock, waitlist is for out-of-stock products only', NEW.product_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS waitlist_only_out_of_stock ON public.product_waitlist;
CREATE TRIGGER waitlist_only_out_of_stock BEFORE INSERT ON public.product_waitlist
FOR EACH ROW EXECUTE FUNCTION public.check_waitlist_only_out_of_stock();

CREATE TABLE IF NOT EXISTS public.market_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL,
  reason text NOT NULL,
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS market_reports_shop_id_idx ON public.market_reports (shop_id);
GRANT SELECT, INSERT, UPDATE ON public.market_reports TO authenticated;
GRANT ALL ON public.market_reports TO service_role;
ALTER TABLE public.market_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "registered users report" ON public.market_reports;
CREATE POLICY "registered users report" ON public.market_reports FOR INSERT TO authenticated WITH CHECK (reporter_id = auth.uid());
DROP POLICY IF EXISTS "admin reads reports" ON public.market_reports;
CREATE POLICY "admin reads reports" ON public.market_reports FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "admin resolves reports" ON public.market_reports;
CREATE POLICY "admin resolves reports" ON public.market_reports FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE IF NOT EXISTS public.product_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('view', 'save', 'contact')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_events_shop_id_idx ON public.product_events (shop_id);
CREATE INDEX IF NOT EXISTS product_events_product_id_idx ON public.product_events (product_id);
GRANT SELECT, INSERT ON public.product_events TO anon, authenticated;
GRANT ALL ON public.product_events TO service_role;
ALTER TABLE public.product_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anyone records product events" ON public.product_events;
CREATE POLICY "anyone records product events" ON public.product_events FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "shop owner reads product events" ON public.product_events;
CREATE POLICY "shop owner reads product events" ON public.product_events FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.shops s WHERE s.id = shop_id AND s.owner_id = auth.uid()) OR
  public.has_role(auth.uid(), 'admin')
);
