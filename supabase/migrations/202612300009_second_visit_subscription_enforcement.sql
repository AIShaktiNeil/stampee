-- Enforce subscription validity inside the database for customer enrollment,
-- stamp awards and reward redemption. Existing functions are redefined with
-- the same signatures and original business logic plus subscription checks.
begin;
-- Give businesses that existed before subscription billing a one-time 30-day
-- trial from migration rollout; new businesses are provisioned by the admin.
insert into public.sv_business_subscriptions(
 business_id,plan_code,monthly_price,status,payment_status,current_period_start,current_period_end,grace_period_days
)
select b.id,'starter',499,'trial','pending',now(),now()+interval '30 days',7
from public.sv_businesses b
where not exists(select 1 from public.sv_business_subscriptions s where s.business_id=b.id);

create or replace function public.sv_business_subscription_is_current(business_id_input uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists (
  select 1 from public.sv_business_subscriptions s
  join public.sv_businesses b on b.id=s.business_id
  where s.business_id=business_id_input
    and b.status='active'
    and s.status in ('active','trial','past_due')
    and s.current_period_end + make_interval(days => s.grace_period_days) >= now()
 );
$$;
revoke all on function public.sv_business_subscription_is_current(uuid) from public, anon;
grant execute on function public.sv_business_subscription_is_current(uuid) to authenticated;

create or replace function public.sv_award_stamp(
  card_id_input uuid,
  request_id_input uuid,
  note_input text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_card public.sv_customer_cards%rowtype;
  v_program public.sv_loyalty_programs%rowtype;
  v_business_status text;
  v_new_stamps integer;
  v_new_status text;
  v_existing public.sv_stamp_transactions%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  if request_id_input is null then
    raise exception 'A unique request ID is required';
  end if;

  select * into v_card
  from public.sv_customer_cards
  where id = card_id_input
  for update;

  if not found then
    raise exception 'Loyalty card not found';
  end if;

  if not public.sv_is_business_member(v_card.business_id) then
    raise exception 'You are not authorised for this business';
  end if;

  select status into v_business_status
  from public.sv_businesses
  where id = v_card.business_id;

  if v_business_status <> 'active' then
    raise exception 'This business is not active';
  end if;
  if not public.sv_business_subscription_is_current(v_card.business_id) then
    raise exception 'This business subscription has expired or is suspended';
  end if;

  select * into v_existing
  from public.sv_stamp_transactions
  where business_id = v_card.business_id
    and request_id = request_id_input;

  if found then
    return jsonb_build_object(
      'success', true,
      'duplicate_request', true,
      'card_id', v_card.id,
      'stamps', v_card.stamps,
      'status', v_card.status
    );
  end if;

  if v_card.status <> 'active' then
    raise exception 'This card is not active';
  end if;

  select * into v_program
  from public.sv_loyalty_programs
  where id = v_card.program_id
    and business_id = v_card.business_id
    and is_active = true;

  if not found then
    raise exception 'Loyalty programme is unavailable';
  end if;

  if v_card.stamps >= v_program.stamps_required then
    raise exception 'This card has already reached its stamp limit';
  end if;

  v_new_stamps := v_card.stamps + 1;
  v_new_status := case
    when v_new_stamps >= v_program.stamps_required then 'completed'
    else 'active'
  end;

  update public.sv_customer_cards
  set stamps = v_new_stamps,
      status = v_new_status,
      completed_at = case when v_new_status = 'completed' then now() else completed_at end,
      updated_at = now()
  where id = v_card.id;

  insert into public.sv_stamp_transactions (
    business_id, card_id, action, stamp_change, note, performed_by, request_id
  ) values (
    v_card.business_id,
    v_card.id,
    'stamp_added',
    1,
    nullif(trim(coalesce(note_input, '')), ''),
    v_user_id,
    request_id_input
  );

  if v_new_status = 'completed' then
    insert into public.sv_stamp_transactions (
      business_id, card_id, action, stamp_change, performed_by
    ) values (
      v_card.business_id, v_card.id, 'card_completed', 0, v_user_id
    );
  end if;

  return jsonb_build_object(
    'success', true,
    'duplicate_request', false,
    'card_id', v_card.id,
    'stamps', v_new_stamps,
    'stamps_required', v_program.stamps_required,
    'status', v_new_status,
    'reward_name', v_program.reward_name
  );
end;
$$;

revoke all on function public.sv_award_stamp(uuid, uuid, text) from public, anon;
grant execute on function public.sv_award_stamp(uuid, uuid, text) to authenticated;

create or replace function public.sv_redeem_reward(card_id_input uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_card public.sv_customer_cards%rowtype;
  v_program public.sv_loyalty_programs%rowtype;
  v_redemption_id uuid;
  v_code text;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  select * into v_card
  from public.sv_customer_cards
  where id = card_id_input
  for update;

  if not found then
    raise exception 'Loyalty card not found';
  end if;

  if not public.sv_is_business_member(v_card.business_id) then
    raise exception 'You are not authorised for this business';
  end if;
  if not public.sv_business_subscription_is_current(v_card.business_id) then
    raise exception 'This business subscription has expired or is suspended';
  end if;

  if v_card.status <> 'completed' then
    raise exception 'The card must be completed before reward redemption';
  end if;

  select * into v_program
  from public.sv_loyalty_programs
  where id = v_card.program_id
    and business_id = v_card.business_id;

  if not found then
    raise exception 'Loyalty programme not found';
  end if;

  v_code := upper(encode(extensions.gen_random_bytes(6), 'hex'));

  insert into public.sv_reward_redemptions (
    business_id, card_id, customer_id, redeemed_by, redemption_code
  ) values (
    v_card.business_id, v_card.id, v_card.customer_id, v_user_id, v_code
  )
  returning id into v_redemption_id;

  update public.sv_customer_cards
  set status = 'redeemed',
      redeemed_at = now(),
      updated_at = now()
  where id = v_card.id;

  insert into public.sv_stamp_transactions (
    business_id, card_id, action, stamp_change, note, performed_by
  ) values (
    v_card.business_id, v_card.id, 'reward_redeemed', 0,
    'Reward redeemed: ' || v_program.reward_name, v_user_id
  );

  return jsonb_build_object(
    'success', true,
    'redemption_id', v_redemption_id,
    'redemption_code', v_code,
    'reward_name', v_program.reward_name,
    'card_id', v_card.id
  );
exception
  when unique_violation then
    raise exception 'This reward has already been redeemed';
end;
$$;

revoke all on function public.sv_redeem_reward(uuid) from public, anon;
grant execute on function public.sv_redeem_reward(uuid) to authenticated;


create or replace function public.sv_join_program(
  business_slug_input text,
  program_id_input uuid,
  full_name_input text default null,
  contact_email_input text default null,
  mobile_input text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_business public.sv_businesses%rowtype;
  v_program public.sv_loyalty_programs%rowtype;
  v_customer_id uuid;
  v_card public.sv_customer_cards%rowtype;
  v_name text;
  v_already_joined boolean := false;
begin
  if v_user_id is null then raise exception 'Sign in or create an account before joining'; end if;

  select * into v_business
  from public.sv_businesses
  where slug = lower(trim(coalesce(business_slug_input, '')))
    and status = 'active';
  if not found then raise exception 'This business is not currently accepting loyalty members'; end if;
  if not public.sv_business_subscription_is_current(v_business.id) then
    raise exception 'This business subscription has expired or is suspended';
  end if;

  select * into v_program
  from public.sv_loyalty_programs
  where id = program_id_input
    and business_id = v_business.id
    and is_active = true;
  if not found then raise exception 'This loyalty programme is unavailable'; end if;

  v_name := coalesce(
    nullif(trim(coalesce(full_name_input, '')), ''),
    nullif(trim(coalesce((select raw_user_meta_data->>'full_name' from auth.users where id = v_user_id), '')), ''),
    nullif(split_part(coalesce((select email from auth.users where id = v_user_id), ''), '@', 1), ''),
    'Customer'
  );

  insert into public.sv_customer_accounts(user_id, full_name, contact_email, mobile)
  values (
    v_user_id, v_name,
    nullif(trim(coalesce(contact_email_input, '')), ''),
    nullif(trim(coalesce(mobile_input, '')), '')
  )
  on conflict (user_id) do update
    set full_name = case when excluded.full_name <> 'Customer' then excluded.full_name else sv_customer_accounts.full_name end,
        contact_email = coalesce(excluded.contact_email, sv_customer_accounts.contact_email),
        mobile = coalesce(excluded.mobile, sv_customer_accounts.mobile),
        updated_at = now()
  returning id into v_customer_id;

  select * into v_card
  from public.sv_customer_cards
  where program_id = v_program.id and customer_id = v_customer_id and status = 'active'
  for update;

  if not found then
    insert into public.sv_customer_cards(business_id, program_id, customer_id)
    values (v_business.id, v_program.id, v_customer_id)
    returning * into v_card;

    insert into public.sv_stamp_transactions(
      business_id, card_id, action, stamp_change, note, performed_by
    ) values (
      v_business.id, v_card.id, 'card_issued', 0, 'Customer joined via QR enrollment', v_user_id
    );
  else
    v_already_joined := true;
  end if;

  return jsonb_build_object(
    'success', true,
    'already_joined', v_already_joined,
    'card_id', v_card.id,
    'business_name', v_business.name,
    'program_name', v_program.name,
    'reward_name', v_program.reward_name,
    'stamps_required', v_program.stamps_required,
    'stamps', v_card.stamps,
    'status', v_card.status
  );
end;
$$;

revoke all on function public.sv_join_program(text, uuid, text, text, text) from public, anon;
grant execute on function public.sv_join_program(text, uuid, text, text, text) to authenticated;

commit;

-- Correct first-payment period anchoring: the first recorded payment starts
-- the paid month today; subsequent payments extend from the later of expiry or now.
begin;
create or replace function public.sv_admin_record_subscription_payment(
 business_id_input uuid, amount_input numeric, method_input text,
 reference_input text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.sv_business_subscriptions%rowtype; v_start timestamptz; v_end timestamptz; v_payment_id uuid;
begin
 if not public.sv_is_platform_admin() then raise exception 'Platform administrator access required'; end if;
 if amount_input <= 0 then raise exception 'Payment amount must be greater than zero'; end if;
 if method_input not in ('upi','bank_transfer','cash','other') then raise exception 'Invalid payment method'; end if;
 select * into s from public.sv_business_subscriptions where business_id=business_id_input for update;
 if not found then raise exception 'Create a subscription before recording a payment'; end if;
 v_start := case when s.last_payment_at is null then now() else greatest(s.current_period_end, now()) end;
 v_end := v_start + interval '1 month';
 insert into public.sv_subscription_payments(subscription_id,business_id,amount,payment_method,reference,period_start,period_end,recorded_by)
 values(s.id,business_id_input,amount_input,method_input,nullif(trim(coalesce(reference_input,'')),''),v_start,v_end,auth.uid())
 returning id into v_payment_id;
 update public.sv_business_subscriptions set status=case when status='suspended' then 'suspended' else 'active' end,
  payment_status='paid',current_period_start=v_start,current_period_end=v_end,last_payment_at=now(),updated_at=now()
 where id=s.id;
 return jsonb_build_object('success',true,'payment_id',v_payment_id,'period_end',v_end);
end; $$;
revoke all on function public.sv_admin_record_subscription_payment(uuid,numeric,text,text) from public, anon;
grant execute on function public.sv_admin_record_subscription_payment(uuid,numeric,text,text) to authenticated;
commit;
