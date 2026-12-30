-- Private platform administrator allowlist. No public self-registration.
create table if not exists public.sv_platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.sv_platform_admins enable row level security;
revoke all on public.sv_platform_admins from anon, authenticated;
create or replace function public.sv_is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.sv_platform_admins a where a.user_id=(select auth.uid()) and a.is_active=true);
$$;
revoke all on function public.sv_is_platform_admin() from public, anon;
grant execute on function public.sv_is_platform_admin() to authenticated;
create or replace function public.sv_admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
 if not public.sv_is_platform_admin() then raise exception 'Platform administrator access required'; end if;
 select jsonb_build_object(
  'businesses_total',(select count(*) from public.sv_businesses),
  'businesses_pending',(select count(*) from public.sv_businesses where status='pending'),
  'businesses_active',(select count(*) from public.sv_businesses where status='active'),
  'businesses_suspended',(select count(*) from public.sv_businesses where status='suspended'),
  'customers_total',(select count(*) from public.sv_customer_accounts),
  'cards_total',(select count(*) from public.sv_customer_cards),
  'cards_completed',(select count(*) from public.sv_customer_cards where status='completed'),
  'redemptions_total',(select count(*) from public.sv_reward_redemptions where status='redeemed')
 ) into v;
 return v;
end; $$;
create or replace function public.sv_admin_list_businesses() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
 if not public.sv_is_platform_admin() then raise exception 'Platform administrator access required'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',b.id,'name',b.name,'slug',b.slug,'status',b.status,'created_at',b.created_at,
  'owner_user_id',b.created_by,
  'program_count',(select count(*) from public.sv_loyalty_programs p where p.business_id=b.id),
  'customer_count',(select count(distinct c.customer_id) from public.sv_customer_cards c where c.business_id=b.id)
 ) order by b.created_at desc),'[]'::jsonb) into v from public.sv_businesses b;
 return v;
end; $$;
create or replace function public.sv_admin_set_business_status(business_id_input uuid,status_input text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
 if not public.sv_is_platform_admin() then raise exception 'Platform administrator access required'; end if;
 if status_input not in ('pending','active','suspended') then raise exception 'Invalid business status'; end if;
 update public.sv_businesses set status=status_input,updated_at=now() where id=business_id_input;
 if not found then raise exception 'Business not found'; end if;
 return jsonb_build_object('success',true,'status',status_input);
end; $$;
revoke all on function public.sv_admin_overview() from public, anon;
revoke all on function public.sv_admin_list_businesses() from public, anon;
revoke all on function public.sv_admin_set_business_status(uuid,text) from public, anon;
grant execute on function public.sv_admin_overview() to authenticated;
grant execute on function public.sv_admin_list_businesses() to authenticated;
grant execute on function public.sv_admin_set_business_status(uuid,text) to authenticated;