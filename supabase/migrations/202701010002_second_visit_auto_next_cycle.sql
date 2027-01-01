-- Automatically issue the next loyalty card cycle after a successful reward redemption.
-- The redemption, previous-card closure, next-card issuance and audit entry are atomic.
begin;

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
  v_next_card public.sv_customer_cards%rowtype;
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
    and business_id = v_card.business_id
    and is_active = true;

  if not found then
    raise exception 'Loyalty programme is not active';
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

  -- The old card is now redeemed, so the one-active-card constraint permits
  -- a new card for the same customer and programme.
  insert into public.sv_customer_cards (
    business_id, program_id, customer_id, stamps, status
  ) values (
    v_card.business_id, v_card.program_id, v_card.customer_id, 0, 'active'
  )
  returning * into v_next_card;

  insert into public.sv_stamp_transactions (
    business_id, card_id, action, stamp_change, note, performed_by
  ) values (
    v_card.business_id, v_next_card.id, 'card_issued', 0,
    'Next loyalty cycle issued after reward redemption of card ' || v_card.id::text,
    v_user_id
  );

  return jsonb_build_object(
    'success', true,
    'redemption_id', v_redemption_id,
    'redemption_code', v_code,
    'reward_name', v_program.reward_name,
    'card_id', v_card.id,
    'previous_card_status', 'redeemed',
    'next_card_id', v_next_card.id,
    'next_card_stamps', v_next_card.stamps,
    'next_card_status', v_next_card.status,
    'stamps_required', v_program.stamps_required
  );
exception
  when unique_violation then
    raise exception 'This reward has already been redeemed or the next loyalty cycle already exists';
end;
$$;

revoke all on function public.sv_redeem_reward(uuid) from public, anon;
grant execute on function public.sv_redeem_reward(uuid) to authenticated;


-- Backfill one fresh active cycle for customers whose latest card was already
-- redeemed before this migration, so existing test customers are not stranded.
with latest_redeemed as (
  select distinct on (cc.program_id, cc.customer_id)
    cc.business_id, cc.program_id, cc.customer_id, cc.id as previous_card_id
  from public.sv_customer_cards cc
  where cc.status = 'redeemed'
    and exists (
      select 1 from public.sv_loyalty_programs lp
      where lp.id = cc.program_id and lp.is_active = true
    )
  order by cc.program_id, cc.customer_id, cc.redeemed_at desc nulls last, cc.issued_at desc
),
issued as (
  insert into public.sv_customer_cards (business_id, program_id, customer_id, stamps, status)
  select lr.business_id, lr.program_id, lr.customer_id, 0, 'active'
  from latest_redeemed lr
  where not exists (
    select 1 from public.sv_customer_cards active
    where active.program_id = lr.program_id
      and active.customer_id = lr.customer_id
      and active.status = 'active'
  )
  returning id, business_id
)
insert into public.sv_stamp_transactions (
  business_id, card_id, action, stamp_change, note
)
select i.business_id, i.id, 'card_issued', 0,
       'Next loyalty cycle issued during automatic-cycle migration'
from issued i;

commit;
