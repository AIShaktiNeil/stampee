-- Business analytics metrics and date-filtered activity for Second Visit.
begin;

create or replace function public.sv_business_dashboard_metrics(
  business_id_input uuid,
  date_from_input date default null,
  date_to_input date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_from timestamptz;
  v_to timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if not public.sv_is_business_member(business_id_input) then
    raise exception 'Not authorised for this business';
  end if;
  if date_from_input is not null and date_to_input is not null and date_from_input > date_to_input then
    raise exception 'Start date must be on or before end date';
  end if;

  v_from := case when date_from_input is null then null else date_from_input::timestamptz end;
  v_to := case when date_to_input is null then null else (date_to_input + 1)::timestamptz end;

  select jsonb_build_object(
    'total_stamps_awarded', count(*) filter (where t.action = 'stamp_added'),
    'rewards_earned', count(*) filter (where t.action = 'card_completed'),
    'rewards_redeemed', count(*) filter (where t.action = 'reward_redeemed'),
    'repeat_customers', (
      select count(*) from (
        select cc.customer_id
        from public.sv_customer_cards cc
        where cc.business_id = business_id_input
        group by cc.customer_id
        having count(*) > 1
      ) repeat_rows
    ),
    'total_customers', (
      select count(distinct cc.customer_id)
      from public.sv_customer_cards cc
      where cc.business_id = business_id_input
    )
  ) into v_result
  from public.sv_stamp_transactions t
  where t.business_id = business_id_input
    and (v_from is null or t.created_at >= v_from)
    and (v_to is null or t.created_at < v_to);

  return v_result;
end;
$$;

drop function if exists public.sv_business_recent_activity(uuid, integer);

create function public.sv_business_recent_activity(
  business_id_input uuid,
  limit_input integer default 30,
  date_from_input date default null,
  date_to_input date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_from timestamptz;
  v_to timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if not public.sv_is_business_member(business_id_input) then
    raise exception 'Not authorised for this business';
  end if;
  if date_from_input is not null and date_to_input is not null and date_from_input > date_to_input then
    raise exception 'Start date must be on or before end date';
  end if;

  v_from := case when date_from_input is null then null else date_from_input::timestamptz end;
  v_to := case when date_to_input is null then null else (date_to_input + 1)::timestamptz end;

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
      and (v_from is null or t.created_at >= v_from)
      and (v_to is null or t.created_at < v_to)
    order by t.created_at desc
    limit greatest(1, least(coalesce(limit_input, 30), 100))
  ) x;

  return v_result;
end;
$$;

revoke all on function public.sv_business_dashboard_metrics(uuid,date,date) from public, anon;
grant execute on function public.sv_business_dashboard_metrics(uuid,date,date) to authenticated;
revoke all on function public.sv_business_recent_activity(uuid,integer,date,date) from public, anon;
grant execute on function public.sv_business_recent_activity(uuid,integer,date,date) to authenticated;

commit;
