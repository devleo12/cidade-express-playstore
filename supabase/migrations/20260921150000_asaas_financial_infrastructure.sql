-- Cidade Express: provider-neutral financial infrastructure for Asaas API v3.
-- Additive migration: preserves legacy payments, wallets and transactions.

create schema if not exists private;

do $$ begin
  create type public.provider_environment as enum ('sandbox', 'production');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.financial_account_status as enum
    ('NOT_CREATED','CREATING','PENDING','AWAITING_APPROVAL','APPROVED','REJECTED','BLOCKED','ERROR');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.financial_payment_status as enum
    ('CREATED','PENDING','AWAITING_RISK_ANALYSIS','CONFIRMED','RECEIVED','OVERDUE',
     'REFUND_IN_PROGRESS','PARTIALLY_REFUNDED','REFUNDED','CHARGEBACK','FAILED','CANCELLED');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.financial_operation_status as enum
    ('CREATED','PENDING','PROCESSING','DONE','FAILED','CANCELLED','BLOCKED');
exception when duplicate_object then null; end $$;

create table if not exists public.financial_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_type text not null check (owner_type in ('platform','company','courier')),
  company_id uuid references public.companies(id) on delete restrict,
  courier_id uuid references public.couriers(id) on delete restrict,
  provider text not null default 'asaas',
  environment public.provider_environment not null,
  provider_account_id text,
  recipient_id text,
  account_status public.financial_account_status not null default 'NOT_CREATED',
  onboarding_status text,
  provider_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((owner_type='platform' and company_id is null and courier_id is null)
      or (owner_type='company' and company_id is not null and courier_id is null)
      or (owner_type='courier' and courier_id is not null and company_id is null))
);
create unique index if not exists financial_accounts_platform_uq
  on public.financial_accounts(provider, environment) where owner_type='platform';
create unique index if not exists financial_accounts_company_uq
  on public.financial_accounts(company_id, provider, environment) where company_id is not null;
create unique index if not exists financial_accounts_courier_uq
  on public.financial_accounts(courier_id, provider, environment) where courier_id is not null;
create unique index if not exists financial_accounts_provider_uq
  on public.financial_accounts(provider, environment, provider_account_id)
  where provider_account_id is not null;
create index if not exists financial_accounts_recipient_idx on public.financial_accounts(recipient_id);

-- API keys are deliberately outside the exposed public schema. Values must be
-- envelope-encrypted by a KMS/Vault before insertion; plaintext is forbidden.
create table if not exists private.payment_provider_credentials (
  financial_account_id uuid primary key references public.financial_accounts(id) on delete cascade,
  provider text not null,
  environment public.provider_environment not null,
  ciphertext text not null check (length(ciphertext) > 32),
  key_version text not null,
  created_at timestamptz not null default now(),
  rotated_at timestamptz
);
revoke all on private.payment_provider_credentials from public, anon, authenticated;

create table if not exists public.provider_customers (
  id uuid primary key default gen_random_uuid(),
  internal_customer_id uuid not null references public.users(id) on delete restrict,
  financial_account_id uuid not null references public.financial_accounts(id) on delete restrict,
  provider text not null default 'asaas',
  environment public.provider_environment not null,
  provider_customer_id text not null,
  external_reference text not null,
  created_at timestamptz not null default now(),
  unique(internal_customer_id, financial_account_id, provider, environment),
  unique(provider, environment, financial_account_id, provider_customer_id)
);

alter table public.orders add column if not exists subtotal_products numeric(14,2);
alter table public.orders add column if not exists platform_fee numeric(14,2) not null default 0;
alter table public.orders add column if not exists discount numeric(14,2) not null default 0;
alter table public.orders add column if not exists additional_fee numeric(14,2) not null default 0;
alter table public.orders add column if not exists gross_total numeric(14,2);
alter table public.orders add column if not exists provider_fee numeric(14,2) not null default 0;
alter table public.orders add column if not exists store_net numeric(14,2);
alter table public.orders add column if not exists platform_net numeric(14,2);
alter table public.orders add column if not exists courier_net numeric(14,2);
alter table public.orders add column if not exists refund_total numeric(14,2) not null default 0;
update public.orders set gross_total=round(total_price::numeric,2) where gross_total is null;
update public.orders set subtotal_products=greatest(round(total_price::numeric,2)-round(coalesce(delivery_fee,0)::numeric,2),0)
 where subtotal_products is null;
alter table public.orders add constraint orders_financial_amounts_nonnegative
  check (coalesce(subtotal_products,0)>=0 and coalesce(delivery_fee,0)>=0 and platform_fee>=0
    and discount>=0 and additional_fee>=0 and coalesce(gross_total,0)>=0 and provider_fee>=0
    and refund_total>=0) not valid;

alter table public.payments add column if not exists provider_environment public.provider_environment;
alter table public.payments add column if not exists provider_status text;
alter table public.payments add column if not exists normalized_status public.financial_payment_status;
alter table public.payments add column if not exists external_reference text;
alter table public.payments add column if not exists financial_account_id uuid references public.financial_accounts(id);
alter table public.payments add column if not exists correlation_id uuid not null default gen_random_uuid();
update public.payments set provider_environment='sandbox' where provider_environment is null;
update public.payments set external_reference=order_id::text where external_reference is null;
create index if not exists payments_external_reference_idx on public.payments(external_reference);
create index if not exists payments_provider_status_idx on public.payments(provider_environment, normalized_status);

create table if not exists public.payment_splits (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete restrict,
  recipient_account_id uuid not null references public.financial_accounts(id) on delete restrict,
  recipient_type text not null check (recipient_type in ('platform','store','courier')),
  amount numeric(14,2) not null check (amount > 0),
  provider_split_id text,
  external_reference text not null,
  status public.financial_operation_status not null default 'CREATED',
  provider_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(payment_id, recipient_type, recipient_account_id)
);

create table if not exists public.courier_assignment_history (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.deliveries(id) on delete restrict,
  courier_id uuid not null references public.couriers(id) on delete restrict,
  assigned_at timestamptz not null default now(),
  unassigned_at timestamptz,
  reason text
);
create index if not exists courier_assignment_history_delivery_idx
  on public.courier_assignment_history(delivery_id, assigned_at desc);

create table if not exists public.courier_payouts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  delivery_id uuid not null references public.deliveries(id) on delete restrict,
  courier_id uuid not null references public.couriers(id) on delete restrict,
  payout_type text not null default 'DELIVERY_FEE',
  amount numeric(14,2) not null check (amount > 0),
  provider text not null default 'asaas',
  environment public.provider_environment not null,
  provider_transfer_id text,
  external_reference text not null,
  status public.financial_operation_status not null default 'CREATED',
  provider_status text,
  correlation_id uuid not null default gen_random_uuid(),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz,
  unique(delivery_id, payout_type, environment),
  unique(provider, environment, provider_transfer_id)
);
create index if not exists courier_payouts_status_idx on public.courier_payouts(environment,status,created_at);

create table if not exists public.payment_refunds (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete restrict,
  provider_refund_id text,
  amount numeric(14,2) not null check (amount > 0),
  reason text,
  status public.financial_operation_status not null default 'CREATED',
  provider_status text,
  external_reference text not null,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  unique(payment_id, external_reference)
);

create table if not exists public.payment_escrows (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null unique references public.payments(id) on delete restrict,
  provider_escrow_id text not null,
  status public.financial_operation_status not null default 'PENDING',
  expiration_date timestamptz,
  released_at timestamptz,
  released_by uuid references public.users(id),
  release_reason text,
  unique(provider_escrow_id)
);

create table if not exists public.financial_ledger (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id) on delete restrict,
  payment_id uuid references public.payments(id) on delete restrict,
  payout_id uuid references public.courier_payouts(id) on delete restrict,
  entry_type text not null,
  account_type text not null,
  account_reference uuid,
  direction text not null check (direction in ('DEBIT','CREDIT')),
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null default 'BRL',
  environment public.provider_environment not null,
  correlation_id uuid not null,
  external_reference text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(entry_type, external_reference, direction, account_type)
);
create index if not exists financial_ledger_order_idx on public.financial_ledger(order_id,created_at);
create index if not exists financial_ledger_correlation_idx on public.financial_ledger(correlation_id);

create table if not exists public.provider_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  environment public.provider_environment not null,
  provider_event_id text not null,
  event_type text not null,
  resource_id text,
  payload jsonb not null,
  status public.financial_operation_status not null default 'PENDING',
  attempts integer not null default 0,
  last_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique(provider, environment, provider_event_id)
);
create index if not exists webhook_events_pending_idx on public.provider_webhook_events(status,received_at);

create table if not exists public.financial_outbox (
  id uuid primary key default gen_random_uuid(),
  aggregate_type text not null,
  aggregate_id uuid not null,
  operation text not null,
  idempotency_key text not null unique,
  payload jsonb not null,
  status public.financial_operation_status not null default 'PENDING',
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists financial_outbox_pending_idx on public.financial_outbox(status,available_at);

-- All financial tables are service-only by default. Narrow SELECT policies expose
-- only the minimum records belonging to the authenticated actor.
alter table public.financial_accounts enable row level security;
alter table public.provider_customers enable row level security;
alter table public.payment_splits enable row level security;
alter table public.courier_assignment_history enable row level security;
alter table public.courier_payouts enable row level security;
alter table public.payment_refunds enable row level security;
alter table public.payment_escrows enable row level security;
alter table public.financial_ledger enable row level security;
alter table public.provider_webhook_events enable row level security;
alter table public.financial_outbox enable row level security;

create policy financial_accounts_owner_read on public.financial_accounts for select to authenticated
using (
  (owner_type='company' and exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())))
  or (owner_type='courier' and exists(select 1 from public.couriers c where c.id=courier_id and c.user_id=(select auth.uid())))
  or exists(select 1 from public.users u where u.id=(select auth.uid()) and u.user_type='admin')
);
create policy courier_payout_owner_read on public.courier_payouts for select to authenticated
using (
  exists(select 1 from public.couriers c where c.id=courier_id and c.user_id=(select auth.uid()))
  or exists(select 1 from public.users u where u.id=(select auth.uid()) and u.user_type='admin')
);
create policy financial_ledger_actor_read on public.financial_ledger for select to authenticated
using (
  exists(select 1 from public.orders o where o.id=order_id and o.client_id=(select auth.uid()))
  or exists(select 1 from public.companies c join public.orders o on o.company_id=c.id where o.id=order_id and c.owner_id=(select auth.uid()))
  or exists(select 1 from public.couriers c join public.orders o on o.courier_id=c.id where o.id=order_id and c.user_id=(select auth.uid()))
  or exists(select 1 from public.users u where u.id=(select auth.uid()) and u.user_type='admin')
);

revoke all on public.financial_accounts, public.provider_customers,
  public.payment_splits, public.courier_assignment_history, public.courier_payouts,
  public.payment_refunds, public.payment_escrows, public.financial_ledger,
  public.provider_webhook_events, public.financial_outbox from anon;
revoke all on public.financial_accounts, public.provider_customers,
  public.payment_splits, public.courier_assignment_history, public.courier_payouts,
  public.payment_refunds, public.payment_escrows, public.financial_ledger,
  public.provider_webhook_events, public.financial_outbox from authenticated;
grant select on public.financial_accounts, public.courier_payouts, public.financial_ledger to authenticated;

-- Atomic payout eligibility + outbox creation. Only service_role may execute it.
create or replace function private.request_courier_payout(p_order_id uuid, p_environment public.provider_environment)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_order public.orders; v_delivery public.deliveries; v_payout_id uuid; v_amount numeric(14,2);
begin
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.status<>'delivered' or v_order.payment_status<>'paid' then
    raise exception 'ORDER_NOT_ELIGIBLE_FOR_PAYOUT';
  end if;
  select * into v_delivery from public.deliveries where order_id=p_order_id for update;
  if not found or v_delivery.status<>'delivered' or v_delivery.courier_id is null
     or v_delivery.courier_id is distinct from v_order.courier_id then
    raise exception 'DELIVERY_NOT_ELIGIBLE_FOR_PAYOUT';
  end if;
  if not exists(select 1 from public.financial_accounts a where a.courier_id=v_delivery.courier_id
    and a.environment=p_environment and a.account_status='APPROVED' and a.recipient_id is not null) then
    raise exception 'COURIER_FINANCIAL_ACCOUNT_NOT_APPROVED';
  end if;
  v_amount:=round(coalesce(v_delivery.valor_entrega,v_order.delivery_fee)::numeric,2);
  if v_amount<=0 then raise exception 'INVALID_PAYOUT_AMOUNT'; end if;
  insert into public.courier_payouts(order_id,delivery_id,courier_id,amount,environment,external_reference)
  values(v_order.id,v_delivery.id,v_delivery.courier_id,v_amount,p_environment,
    'courier-payout:'||v_delivery.id||':DELIVERY_FEE:'||p_environment)
  on conflict(delivery_id,payout_type,environment) do update set updated_at=now()
  returning id into v_payout_id;
  insert into public.financial_outbox(aggregate_type,aggregate_id,operation,idempotency_key,payload)
  values('courier_payout',v_payout_id,'CREATE_TRANSFER','courier-payout:'||v_payout_id,
    jsonb_build_object('payoutId',v_payout_id)) on conflict(idempotency_key) do nothing;
  return v_payout_id;
end $$;
revoke all on function private.request_courier_payout(uuid,public.provider_environment) from public,anon,authenticated;
grant usage on schema private to service_role;
grant execute on function private.request_courier_payout(uuid,public.provider_environment) to service_role;

-- Ledger is append-only even for privileged application code.
create or replace function private.prevent_financial_ledger_mutation() returns trigger
language plpgsql set search_path='' as $$ begin raise exception 'FINANCIAL_LEDGER_IS_APPEND_ONLY'; end $$;
drop trigger if exists financial_ledger_immutable on public.financial_ledger;
create trigger financial_ledger_immutable before update or delete on public.financial_ledger
for each row execute function private.prevent_financial_ledger_mutation();

