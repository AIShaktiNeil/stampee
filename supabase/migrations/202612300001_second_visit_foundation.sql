-- Second Visit foundation schema
-- Additive migration: preserves all existing Stampee tables and data.
-- Apply after reviewing in Supabase SQL Editor.

begin;

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.sv_businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  logo_url text,
  primary_color text not null default '#2563EB',
  status text not null default 'pending'
    check (status in ('pending','active','suspended')),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sv_business_memberships (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.sv_businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'staff' check (role in ('owner','manager','staff')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);

create table if not exists public.sv_customer_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  full_name text not null,
  contact_email text,
  mobile text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sv_loyalty_programs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.sv_businesses(id) on delete cascade,
  name text not null,
  description text,
  stamps_required integer not null check (stamps_required between 2 and 100),
  reward_name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sv_customer_cards (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.sv_businesses(id) on delete cascade,
  program_id uuid not null references public.sv_loyalty_programs(id) on delete restrict,
  customer_id uuid not null references public.sv_customer_accounts(id) on delete cascade,
  stamps integer not null default 0 check (stamps >= 0),
  status text not null default 'active'
    check (status in ('active','completed','redeemed','cancelled')),
  issued_at timestamptz not null default now(),
  completed_at timestamptz,
  redeemed_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint sv_card_stamps_within_program check (stamps <= 100)
);

-- One active card per customer per programme. A new card can be issued
-- after the previous card is completed, redeemed, or cancelled.
create unique index if not exists sv_one_active_card_per_customer_program
  on public.sv_customer_cards (program_id, customer_id)
  where status = 'active';

create index if not exists sv_memberships_user_idx
  on public.sv_business_memberships (user_id, business_id)
  where is_active = true;
create index if not exists sv_programs_business_idx
  on public.sv_loyalty_programs (business_id);
create index if not exists sv_cards_business_idx
  on public.sv_customer_cards (business_id, issued_at desc);
create index if not exists sv_cards_customer_idx
  on public.sv_customer_cards (customer_id, issued_at desc);

create table if not exists public.sv_stamp_transactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.sv_businesses(id) on delete cascade,
  card_id uuid not null references public.sv_customer_cards(id) on delete cascade,
  action text not null check (action in ('stamp_added','stamp_removed','card_issued','card_completed','card_cancelled','reward_redeemed')),
  stamp_change integer not null default 0,
  note text,
  performed_by uuid references auth.users(id) on delete set null,
  request_id uuid,
  created_at timestamptz not null default now(),
  unique (business_id, request_id)
);

create index if not exists sv_stamp_transactions_card_idx
  on public.sv_stamp_transactions (card_id, created_at desc);

create table if not exists public.sv_reward_redemptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.sv_businesses(id) on delete cascade,
  card_id uuid not null references public.sv_customer_cards(id) on delete restrict,
  customer_id uuid not null references public.sv_customer_accounts(id) on delete restrict,
  redeemed_by uuid references auth.users(id) on delete set null,
  status text not null default 'redeemed' check (status in ('redeemed','cancelled')),
  redemption_code text unique,
  created_at timestamptz not null default now()
);

create index if not exists sv_redemptions_business_idx
  on public.sv_reward_redemptions (business_id, created_at desc);
create index if not exists sv_redemptions_customer_idx
  on public.sv_reward_redemptions (customer_id, created_at desc);

-- Helper used by RLS. SECURITY DEFINER avoids recursive membership policies.
create or replace function public.sv_is_business_member(target_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sv_business_memberships m
    where m.business_id = target_business_id
      and m.user_id = (select auth.uid())
      and m.is_active = true
  );
$$;

revoke all on function public.sv_is_business_member(uuid) from public, anon;
grant execute on function public.sv_is_business_member(uuid) to authenticated;

alter table public.sv_businesses enable row level security;
alter table public.sv_business_memberships enable row level security;
alter table public.sv_customer_accounts enable row level security;
alter table public.sv_loyalty_programs enable row level security;
alter table public.sv_customer_cards enable row level security;
alter table public.sv_stamp_transactions enable row level security;
alter table public.sv_reward_redemptions enable row level security;

-- Businesses: only active members can read. Creation is authenticated;
-- onboarding will create the owner membership through a trusted flow.
drop policy if exists sv_business_member_read on public.sv_businesses;
create policy sv_business_member_read on public.sv_businesses
for select to authenticated
using (public.sv_is_business_member(id));

drop policy if exists sv_business_creator_insert on public.sv_businesses;
create policy sv_business_creator_insert on public.sv_businesses
for insert to authenticated
with check (created_by = (select auth.uid()));

drop policy if exists sv_business_owner_update on public.sv_businesses;
create policy sv_business_owner_update on public.sv_businesses
for update to authenticated
using (exists (
  select 1 from public.sv_business_memberships m
  where m.business_id = id and m.user_id = (select auth.uid())
    and m.role = 'owner' and m.is_active
))
with check (exists (
  select 1 from public.sv_business_memberships m
  where m.business_id = id and m.user_id = (select auth.uid())
    and m.role = 'owner' and m.is_active
));

drop policy if exists sv_membership_read on public.sv_business_memberships;
create policy sv_membership_read on public.sv_business_memberships
for select to authenticated
using (user_id = (select auth.uid()) or public.sv_is_business_member(business_id));

drop policy if exists sv_customer_account_read_own on public.sv_customer_accounts;
create policy sv_customer_account_read_own on public.sv_customer_accounts
for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists sv_customer_account_insert_own on public.sv_customer_accounts;
create policy sv_customer_account_insert_own on public.sv_customer_accounts
for insert to authenticated
with check (user_id = (select auth.uid()));

drop policy if exists sv_customer_account_update_own on public.sv_customer_accounts;
create policy sv_customer_account_update_own on public.sv_customer_accounts
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists sv_program_member_read on public.sv_loyalty_programs;
create policy sv_program_member_read on public.sv_loyalty_programs
for select to authenticated
using (public.sv_is_business_member(business_id));

drop policy if exists sv_program_owner_manage on public.sv_loyalty_programs;
create policy sv_program_owner_manage on public.sv_loyalty_programs
for all to authenticated
using (exists (
  select 1 from public.sv_business_memberships m
  where m.business_id = sv_loyalty_programs.business_id
    and m.user_id = (select auth.uid())
    and m.role in ('owner','manager') and m.is_active
))
with check (exists (
  select 1 from public.sv_business_memberships m
  where m.business_id = sv_loyalty_programs.business_id
    and m.user_id = (select auth.uid())
    and m.role in ('owner','manager') and m.is_active
));

drop policy if exists sv_cards_customer_or_business_read on public.sv_customer_cards;
create policy sv_cards_customer_or_business_read on public.sv_customer_cards
for select to authenticated
using (
  exists (
    select 1 from public.sv_customer_accounts c
    where c.id = sv_customer_cards.customer_id
      and c.user_id = (select auth.uid())
  )
  or public.sv_is_business_member(business_id)
);

drop policy if exists sv_transactions_customer_or_business_read on public.sv_stamp_transactions;
create policy sv_transactions_customer_or_business_read on public.sv_stamp_transactions
for select to authenticated
using (
  public.sv_is_business_member(business_id)
  or exists (
    select 1
    from public.sv_customer_cards cc
    join public.sv_customer_accounts ca on ca.id = cc.customer_id
    where cc.id = sv_stamp_transactions.card_id
      and ca.user_id = (select auth.uid())
  )
);

drop policy if exists sv_redemptions_customer_or_business_read on public.sv_reward_redemptions;
create policy sv_redemptions_customer_or_business_read on public.sv_reward_redemptions
for select to authenticated
using (
  public.sv_is_business_member(business_id)
  or exists (
    select 1 from public.sv_customer_accounts ca
    where ca.id = sv_reward_redemptions.customer_id
      and ca.user_id = (select auth.uid())
  )
);

-- Deliberately no direct client INSERT/UPDATE policies for cards,
-- stamp transactions, or redemptions. Secure RPCs will perform those
-- operations atomically and validate the business, staff, and customer.

commit;
