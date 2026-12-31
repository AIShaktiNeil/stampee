-- Securely return only the signed-in user's active business memberships.
-- The portal uses this RPC because direct table SELECT is intentionally restricted.

begin;

create or replace function public.sv_my_business_workspaces()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'business_id', m.business_id,
        'role', m.role,
        'sv_businesses', jsonb_build_object(
          'name', b.name,
          'slug', b.slug,
          'status', b.status
        )
      )
      order by m.created_at
    ),
    '[]'::jsonb
  )
  from public.sv_business_memberships m
  join public.sv_businesses b on b.id = m.business_id
  where m.user_id = (select auth.uid())
    and m.is_active = true;
$$;

revoke all on function public.sv_my_business_workspaces() from public, anon;
grant execute on function public.sv_my_business_workspaces() to authenticated;

commit;
