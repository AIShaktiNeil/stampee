-- Staff scan lookup: only authenticated members of the card's business can view it.
create or replace function public.sv_get_scan_context(card_id_input uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_card public.sv_customer_cards%rowtype;
  v_program public.sv_loyalty_programs%rowtype;
  v_business public.sv_businesses%rowtype;
  v_customer public.sv_customer_accounts%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  select * into v_card from public.sv_customer_cards where id = card_id_input;
  if not found then raise exception 'Card not found'; end if;
  if not public.sv_is_business_member(v_card.business_id) then
    raise exception 'You are not authorised to scan cards for this business';
  end if;
  select * into v_business from public.sv_businesses where id = v_card.business_id;
  select * into v_program from public.sv_loyalty_programs where id = v_card.program_id;
  select * into v_customer from public.sv_customer_accounts where id = v_card.customer_id;
  return jsonb_build_object(
    'card_id',v_card.id,'stamps',v_card.stamps,'status',v_card.status,
    'customer_name',v_customer.full_name,'customer_email',v_customer.contact_email,
    'business_name',v_business.name,'program_name',v_program.name,
    'stamps_required',v_program.stamps_required,'reward_name',v_program.reward_name
  );
end;
$$;
revoke all on function public.sv_get_scan_context(uuid) from public, anon;
grant execute on function public.sv_get_scan_context(uuid) to authenticated;
