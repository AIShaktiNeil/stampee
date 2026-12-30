-- Secure customer enrollment from a business/program QR code.
-- The QR contains a public locator only; card creation is authorised by auth.uid().
begin;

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
