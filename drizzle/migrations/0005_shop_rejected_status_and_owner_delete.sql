ALTER TYPE public.shop_status ADD VALUE IF NOT EXISTS 'rejected';
GRANT DELETE ON public.shops TO authenticated;
CREATE POLICY "owner deletes own shop" ON public.shops FOR DELETE TO authenticated USING (owner_id = auth.uid());