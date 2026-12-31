-- Secure business-scoped programme reads for Second Visit.
begin;

create or replace function public.sv_business_loyalty_programs(business_id_input uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;
  if not public.sv_is_business_member(business_id_input) then
    raise exception 'Not authorised for this business';
  end if;

  select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc), '[]'::jsonb)
    into v_result
  from public.sv_loyalty_programs p
  where p.business_id = business_id_input;

  return v_result;
end;
$$;

revoke all on function public.sv_business_loyalty_programs(uuid) from public, anon;
grant execute on function public.sv_business_loyalty_programs(uuid) to authenticated;

commit;
