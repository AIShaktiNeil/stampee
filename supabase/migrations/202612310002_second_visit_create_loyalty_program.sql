-- Secure owner/manager RPC for creating a loyalty programme.
begin;

create or replace function public.sv_create_loyalty_program(
  business_id_input uuid,
  name_input text,
  reward_name_input text,
  stamps_required_input integer,
  description_input text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_program_id uuid;
  v_name text := nullif(trim(coalesce(name_input, '')), '');
  v_reward text := nullif(trim(coalesce(reward_name_input, '')), '');
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  if v_name is null or v_reward is null then
    raise exception 'Programme name and reward are required';
  end if;
  if stamps_required_input < 2 or stamps_required_input > 100 then
    raise exception 'Stamps required must be between 2 and 100';
  end if;
  if not exists (
    select 1
    from public.sv_business_memberships m
    join public.sv_businesses b on b.id = m.business_id
    where m.business_id = business_id_input
      and m.user_id = v_user_id
      and m.role in ('owner', 'manager')
      and m.is_active = true
      and b.status = 'active'
  ) then
    raise exception 'You are not authorised to manage this business';
  end if;
  if not public.sv_business_subscription_is_current(business_id_input) then
    raise exception 'This business subscription has expired or is suspended';
  end if;

  insert into public.sv_loyalty_programs (
    business_id, name, reward_name, stamps_required, description
  ) values (
    business_id_input, v_name, v_reward, stamps_required_input,
    nullif(trim(coalesce(description_input, '')), '')
  )
  returning id into v_program_id;

  return jsonb_build_object('success', true, 'program_id', v_program_id);
end;
$$;

revoke all on function public.sv_create_loyalty_program(uuid,text,text,integer,text) from public, anon;
grant execute on function public.sv_create_loyalty_program(uuid,text,text,integer,text) to authenticated;

commit;
