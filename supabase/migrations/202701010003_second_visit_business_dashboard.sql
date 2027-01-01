-- Secure business dashboard activity feed for Second Visit.
begin;

create or replace function public.sv_business_recent_activity(
  business_id_input uuid,
  limit_input integer default 25
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if not public.sv_is_business_member(business_id_input) then
    raise exception 'Not authorised for this business';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb)
    into v_result
  from (
    select t.id, t.action, t.stamp_change, t.note, t.created_at,
      ca.full_name as customer_name,
      lp.name as program_name,
      cc.stamps,
      lp.stamps_required,
      lp.reward_name
    from public.sv_stamp_transactions t
    join public.sv_customer_cards cc on cc.id = t.card_id
    join public.sv_customer_accounts ca on ca.id = cc.customer_id
    join public.sv_loyalty_programs lp on lp.id = cc.program_id
    where t.business_id = business_id_input
    order by t.created_at desc
    limit greatest(1, least(coalesce(limit_input, 25), 100))
  ) x;

  return v_result;
end;
$$;

revoke all on function public.sv_business_recent_activity(uuid,integer) from public, anon;
grant execute on function public.sv_business_recent_activity(uuid,integer) to authenticated;

commit;
