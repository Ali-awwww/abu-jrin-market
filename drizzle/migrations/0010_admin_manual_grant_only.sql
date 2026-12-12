-- 0010: admin only by manual grant (Konan defect, verified in 0000:38,42-43)
-- handle_new_user trusted raw_user_meta_data->>'phone' (client-supplied at
-- signUp, unverified) and granted 'admin' when it matched admin_phones.
-- Anyone could sign up claiming the admin phone and become admin.
-- Fix: signup never grants admin; admin_phones auto-grant removed;
-- admin is granted manually by user_id (SQL editor / service_role only).
-- Existing user_roles rows are NOT touched: audit first (see audit query
-- in 0010_admin_manual_grant_only.audit.sql), revoke manually if needed.

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare p text := new.raw_user_meta_data->>'phone';
begin
  insert into public.profiles (id, phone, full_name)
  values (new.id, p, new.raw_user_meta_data->>'full_name');
  insert into public.user_roles (user_id, role) values (new.id, 'user');
  -- No admin grant here, ever: metadata phone is unverified.
  return new;
end $$;

-- Remove the phone-based auto-grant path entirely.
drop trigger if exists on_admin_phone on public.admin_phones;
drop function if exists public.handle_admin_phone();

-- Manual grant/revoke by user_id. Callable only by service_role
-- (SQL editor runs as postgres/service_role); never by app users.
create or replace function public.grant_admin(_user_id uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.user_roles (user_id, role) values (_user_id, 'admin')
  on conflict (user_id, role) do nothing
$$;
revoke execute on function public.grant_admin(uuid) from public, anon, authenticated;
grant execute on function public.grant_admin(uuid) to service_role;

create or replace function public.revoke_admin(_user_id uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.user_roles where user_id = _user_id and role = 'admin'
$$;
revoke execute on function public.revoke_admin(uuid) from public, anon, authenticated;
grant execute on function public.revoke_admin(uuid) to service_role;

-- admin_phones kept as a record only; it grants nothing now.
comment on table public.admin_phones is
  'Record only since 0010: phone match grants nothing. Use grant_admin(user_id).';
