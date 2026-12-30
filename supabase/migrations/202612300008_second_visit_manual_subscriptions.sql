-- Second Visit: manual subscription administration.
-- Payments are recorded by the platform administrator; no gateway is connected.
begin;

create table if not exists public.sv_business_subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null unique references public.sv_businesses(id) on delete cascade,
  plan_code text not null default 'starter' check (plan_code in ('starter','growth','pro','custom')),
  monthly_price numeric(10,2) not null default 499 check (monthly_price >= 0),
  status text not null default 'active' check (status in ('trial','active','past_due','suspended','cancelled')),
  payment_status text not null default 'pending' check (payment_status in ('paid','pending','overdue','waived')),
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz not null default (now() + interval '1 month'),
  grace_period_days integer not null default 7 check (grace_period_days between 0 and 30),
  last_payment_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sv_subscription_payments (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.sv_business_subscriptions(id) on delete cascade,
  business_id uuid not null references public.sv_businesses(id) on delete cascade,
  amount numeric(10,2) not null check (amount > 0),
  payment_method text not null check (payment_method in ('upi','bank_transfer','cash','other')),
  reference text,
  period_start timestamptz not null,
  period_end timestamptz not null,
  recorded_by uuid not null references auth.users(id),
  paid_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists sv_subscription_payments_business_idx
  on public.sv_subscription_payments(business_id, paid_at desc);

alter table public.sv_business_subscriptions enable row level security;
alter table public.sv_subscription_payments enable row level security;
revoke all on public.sv_business_subscriptions from anon, authenticated;
revoke all on public.sv_subscription_payments from anon, authenticated;

create or replace function public.sv_admin_subscription_directory()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
 if not public.sv_is_platform_admin() then raise exception 'Platform administrator access required'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',b.id,'name',b.name,'slug',b.slug,'status',b.status,'created_at',b.created_at,
  'program_count',(select count(*) from public.sv_loyalty_programs p where p.business_id=b.id),
  'customer_count',(select count(distinct c.customer_id) from public.sv_customer_cards c where c.business_id=b.id),
  'subscription',case when s.id is null then null else jsonb_build_object(
    'id',s.id,'plan_code',s.plan_code,'monthly_price',s.monthly_price,'status',s.status,
    'payment_status',s.payment_status,'current_period_start',s.current_period_start,
    'current_period_end',s.current_period_end,'grace_period_days',s.grace_period_days,
    'last_payment_at',s.last_payment_at,'notes',s.notes
  ) end,
  'last_payment', (select jsonb_build_object('amount',p.amount,'method',p.payment_method,'reference',p.reference,'paid_at',p.paid_at)
    from public.sv_subscription_payments p where p.business_id=b.id order by p.paid_at desc limit 1)
 ) order by b.created_at desc),'[]'::jsonb) into v
 from public.sv_businesses b left join public.sv_business_subscriptions s on s.business_id=b.id;
 return v;
end; $$;

create or replace function public.sv_admin_save_subscription(
 business_id_input uuid, plan_code_input text, monthly_price_input numeric,
 period_end_input timestamptz, grace_days_input integer, payment_status_input text,
 notes_input text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
 if not public.sv_is_platform_admin() then raise exception 'Platform administrator access required'; end if;
 if plan_code_input not in ('starter','growth','pro','custom') then raise exception 'Invalid plan'; end if;
 if monthly_price_input < 0 then raise exception 'Monthly price cannot be negative'; end if;
 if period_end_input is null or period_end_input <= now() then raise exception 'Period end must be in the future'; end if;
 if grace_days_input not between 0 and 30 then raise exception 'Grace period must be 0 to 30 days'; end if;
 if payment_status_input not in ('paid','pending','overdue','waived') then raise exception 'Invalid payment status'; end if;
 if not exists(select 1 from public.sv_businesses where id=business_id_input) then raise exception 'Business not found'; end if;
 insert into public.sv_business_subscriptions(business_id,plan_code,monthly_price,status,payment_status,current_period_start,current_period_end,grace_period_days,notes)
 values(business_id_input,plan_code_input,monthly_price_input,'active',payment_status_input,now(),period_end_input,grace_days_input,nullif(trim(coalesce(notes_input,'')),'' ))
 on conflict(business_id) do update set plan_code=excluded.plan_code,monthly_price=excluded.monthly_price,
  status=case when sv_business_subscriptions.status='suspended' then 'active' else sv_business_subscriptions.status end,
  payment_status=excluded.payment_status,
  grace_period_days=excluded.grace_period_days,notes=excluded.notes,updated_at=now();
 select id into v_id from public.sv_business_subscriptions where business_id=business_id_input;
 return jsonb_build_object('success',true,'subscription_id',v_id);
end; $$;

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
 v_start := greatest(s.current_period_end, now());
 v_end := v_start + interval '1 month';
 insert into public.sv_subscription_payments(subscription_id,business_id,amount,payment_method,reference,period_start,period_end,recorded_by)
 values(s.id,business_id_input,amount_input,method_input,nullif(trim(coalesce(reference_input,'')),''),v_start,v_end,auth.uid())
 returning id into v_payment_id;
 update public.sv_business_subscriptions set status='active',payment_status='paid',
  current_period_start=v_start,current_period_end=v_end,last_payment_at=now(),updated_at=now()
 where id=s.id;
 return jsonb_build_object('success',true,'payment_id',v_payment_id,'period_end',v_end);
end; $$;

create or replace function public.sv_admin_set_subscription_status(
 business_id_input uuid, status_input text
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
 if not public.sv_is_platform_admin() then raise exception 'Platform administrator access required'; end if;
 if status_input not in ('trial','active','past_due','suspended','cancelled') then raise exception 'Invalid subscription status'; end if;
 update public.sv_business_subscriptions set status=status_input,updated_at=now() where business_id=business_id_input;
 if not found then raise exception 'Subscription not found'; end if;
 return jsonb_build_object('success',true,'status',status_input);
end; $$;

revoke all on function public.sv_admin_subscription_directory() from public, anon;
revoke all on function public.sv_admin_save_subscription(uuid,text,numeric,timestamptz,integer,text,text) from public, anon;
revoke all on function public.sv_admin_record_subscription_payment(uuid,numeric,text,text) from public, anon;
revoke all on function public.sv_admin_set_subscription_status(uuid,text) from public, anon;
grant execute on function public.sv_admin_subscription_directory() to authenticated;
grant execute on function public.sv_admin_save_subscription(uuid,text,numeric,timestamptz,integer,text,text) to authenticated;
grant execute on function public.sv_admin_record_subscription_payment(uuid,numeric,text,text) to authenticated;
grant execute on function public.sv_admin_set_subscription_status(uuid,text) to authenticated;

commit;
