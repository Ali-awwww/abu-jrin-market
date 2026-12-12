-- Audit: who holds admin today, and did their phone come from signup metadata?
-- Run in SQL editor BEFORE/AFTER 0010. Any admin Ali does not recognise:
--   select public.revoke_admin('<user_id>');
select ur.user_id,
       u.email,
       p.full_name,
       p.phone as profile_phone,
       u.raw_user_meta_data->>'phone' as signup_metadata_phone,
       (p.phone in (select phone from public.admin_phones)) as phone_in_admin_phones,
       u.created_at as user_created_at,
       u.email_confirmed_at,
       u.phone_confirmed_at
from public.user_roles ur
join auth.users u on u.id = ur.user_id
left join public.profiles p on p.id = ur.user_id
where ur.role = 'admin'
order by u.created_at;
