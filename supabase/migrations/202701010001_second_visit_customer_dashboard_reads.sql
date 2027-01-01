-- Secure customer dashboard reads: expose only the signed-in user's own loyalty cards.
begin;

create or replace function public.sv_customer_loyalty_cards()
returns table (
  id uuid,
  stamps integer,
  status text,
  issued_at timestamptz,
  completed_at timestamptz,
  redeemed_at timestamptz,
  program_name text,
  reward_name text,
  stamps_required integer,
  business_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    cc.id,
    cc.stamps,
    cc.status,
    cc.issued_at,
    cc.completed_at,
    cc.redeemed_at,
    lp.name as program_name,
    lp.reward_name,
    lp.stamps_required,
    b.name as business_name
  from public.sv_customer_accounts ca
  join public.sv_customer_cards cc on cc.customer_id = ca.id
  join public.sv_loyalty_programs lp on lp.id = cc.program_id
  join public.sv_businesses b on b.id = cc.business_id
  where ca.user_id = (select auth.uid())
  order by cc.issued_at desc;
$$;

revoke all on function public.sv_customer_loyalty_cards() from public, anon;
grant execute on function public.sv_customer_loyalty_cards() to authenticated;

commit;
