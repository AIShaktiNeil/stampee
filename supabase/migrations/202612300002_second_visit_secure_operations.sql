-- Second Visit secure business onboarding, stamp and redemption operations.
-- Additive migration; does not alter legacy Stampee tables.

begin;

create unique index if not exists sv_one_successful_redemption_per_card
  on public.sv_reward_redemptions (card_id)
  where status = 'redeemed';

create or replace function public.sv_create_business(
  business_name_input text,
  business_slug_input text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_business_id uuid;
  v_name text := nullif(trim(business_name_input), '');
  v_slug text := lower(trim(coalesce(business_slug_input, '')));
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  if v_name is null then
    raise exception 'Business name is required';
  end if;
  if v_slug !~ '^[a-z0-9]+([a-z0-9-]{0,48}[a-z0-9])?$' then
    raise exception 'Slug must contain lowercase letters, numbers, and internal hyphens only';
  end if;

  insert into public.sv_businesses (name, slug, created_by)
  values (v_name, v_slug, v_user_id)
  returning id into v_business_id;

  insert into public.sv_business_memberships (business_id, user_id, role)
  values (v_business_id, v_user_id, 'owner');

  return jsonb_build_object('success', true, 'business_id', v_business_id);
end;
$$;

revoke all on function public.sv_create_business(text, text) from public, anon;
grant execute on function public.sv_create_business(text, text) to authenticated;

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

commit;
