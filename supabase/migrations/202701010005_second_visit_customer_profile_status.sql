-- Return only whether the signed-in user has a customer profile and its own profile ID.
-- This replaces direct browser access to the protected customer-account table.
begin;

create or replace function public.sv_customer_profile_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'exists', exists (
      select 1 from public.sv_customer_accounts ca
      where ca.user_id = (select auth.uid())
    ),
    'customer_id', (
      select ca.id from public.sv_customer_accounts ca
      where ca.user_id = (select auth.uid())
      limit 1
    )
  );
$$;

revoke all on function public.sv_customer_profile_status() from public, anon;
grant execute on function public.sv_customer_profile_status() to authenticated;

commit;
