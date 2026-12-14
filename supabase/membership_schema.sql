-- Run once in the adult organizer's Supabase SQL Editor. The private server key writes these tables; browser access is blocked by RLS.
create table if not exists public.memberships (
  subscription_id text primary key,
  reference text unique,
  customer_id text,
  email text,
  first_name text,
  last_name text,
  status text not null default 'PENDING' check (status in ('PENDING','ACTIVE','CANCELED','COMPLETE','FAILED')),
  amount_kes numeric(12,2) not null,
  currency text not null default 'KES',
  completed_cycles integer not null default 0,
  next_date date,
  fail_reason text,
  updated_at timestamptz not null default now()
);

create table if not exists public.membership_payments (
  invoice_id text primary key,
  subscription_id text not null references public.memberships(subscription_id) on delete cascade,
  state text,
  amount_kes numeric(12,2) not null default 0,
  currency text not null default 'KES',
  provider_ref text,
  created_at timestamptz,
  updated_at timestamptz
);

create table if not exists public.mpesa_payments (
  invoice_id text primary key,
  reference text unique,
  member_name text,
  email text,
  phone_number text,
  state text not null,
  amount_kes numeric(12,2) not null,
  currency text not null default 'KES',
  provider_ref text,
  failed_reason text,
  updated_at timestamptz not null default now()
);

create table if not exists public.online_payments (
  invoice_id text primary key,
  reference text unique,
  email text,
  payer_account text,
  state text not null,
  amount_kes numeric(12,2) not null,
  currency text not null default 'KES',
  provider text,
  provider_ref text,
  failed_reason text,
  updated_at timestamptz not null default now()
);

alter table public.memberships enable row level security;
alter table public.membership_payments enable row level security;
alter table public.mpesa_payments enable row level security;
alter table public.online_payments enable row level security;

-- Add no anon/authenticated policies. Only the private server key should access these records.
