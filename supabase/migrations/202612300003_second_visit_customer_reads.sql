-- Second Visit: customer-safe read access for cards displayed in the customer dashboard.
-- Customers can read only the business/program details attached to their own cards.

begin;

drop policy if exists sv_business_customer_card_read on public.sv_businesses;
create policy sv_business_customer_card_read on public.sv_businesses
for select to authenticated
using (
  exists (
    select 1
    from public.sv_customer_cards cc
    join public.sv_customer_accounts ca on ca.id = cc.customer_id
    where cc.business_id = sv_businesses.id
      and ca.user_id = (select auth.uid())
  )
);

drop policy if exists sv_program_customer_card_read on public.sv_loyalty_programs;
create policy sv_program_customer_card_read on public.sv_loyalty_programs
for select to authenticated
using (
  exists (
    select 1
    from public.sv_customer_cards cc
    join public.sv_customer_accounts ca on ca.id = cc.customer_id
    where cc.program_id = sv_loyalty_programs.id
      and ca.user_id = (select auth.uid())
  )
);

commit;
