create or replace function public.sv_business_customer_directory(business_id_input uuid, search_input text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if not public.sv_is_business_member(business_id_input) then raise exception 'Not authorised for this business'; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.last_activity desc), '[]'::jsonb) into v_result
  from (
    select ca.id as customer_id, ca.full_name, ca.contact_email, ca.mobile,
      count(distinct cc.id)::integer as total_cards,
      coalesce(sum(cc.stamps) filter (where cc.status = 'active'),0)::integer as active_stamps,
      count(distinct cc.id) filter (where cc.status = 'completed')::integer as completed_cards,
      count(distinct cc.id) filter (where cc.status = 'redeemed')::integer as redeemed_cards,
      max(greatest(cc.updated_at, cc.issued_at)) as last_activity,
      coalesce((select jsonb_agg(jsonb_build_object(
        'card_id', c2.id, 'program_name', lp.name, 'reward_name', lp.reward_name,
        'stamps', c2.stamps, 'stamps_required', lp.stamps_required, 'status', c2.status,
        'issued_at', c2.issued_at, 'updated_at', c2.updated_at
      ) order by c2.updated_at desc) from public.sv_customer_cards c2
        join public.sv_loyalty_programs lp on lp.id = c2.program_id
        where c2.business_id = business_id_input and c2.customer_id = ca.id), '[]'::jsonb) as cards
    from public.sv_customer_accounts ca
    join public.sv_customer_cards cc on cc.customer_id = ca.id and cc.business_id = business_id_input
    where search_input is null or trim(search_input) = ''
      or ca.full_name ilike '%' || trim(search_input) || '%'
      or coalesce(ca.mobile,'') ilike '%' || trim(search_input) || '%'
      or coalesce(ca.contact_email,'') ilike '%' || trim(search_input) || '%'
    group by ca.id, ca.full_name, ca.contact_email, ca.mobile
  ) x;
  return v_result;
end; $$;
revoke all on function public.sv_business_customer_directory(uuid,text) from public, anon;
grant execute on function public.sv_business_customer_directory(uuid,text) to authenticated;