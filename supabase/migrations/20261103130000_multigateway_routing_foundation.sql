-- Cidade Express: multigateway foundation. Additive, disabled and shadow-only by default.
-- Public prices are references, never treated as contracted rates.

create table if not exists public.payment_gateway_flags (
  id boolean primary key default true check (id),
  multigateway_enabled boolean not null default false,
  abacatepay_enabled boolean not null default false,
  intelligent_routing_enabled boolean not null default false,
  shadow_mode boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.users(id)
);
insert into public.payment_gateway_flags(id) values(true) on conflict(id) do nothing;

create table if not exists public.payment_gateway_fee_versions (
  id uuid primary key default gen_random_uuid(),
  provider text not null check(provider in ('asaas','abacatepay')),
  method text not null check(method in ('PIX','CREDIT_CARD','BOLETO')),
  installments smallint not null default 1 check(installments between 1 and 12),
  version text not null,
  fixed_cents integer not null default 0 check(fixed_cents >= 0),
  percent_bps integer not null default 0 check(percent_bps between 0 and 9999),
  split_per_recipient_cents integer not null default 0 check(split_per_recipient_cents >= 0),
  withdrawal_cents integer not null default 0 check(withdrawal_cents >= 0),
  transfer_cents integer not null default 0 check(transfer_cents >= 0),
  refund_cents integer not null default 0 check(refund_cents >= 0),
  receivable_days integer not null default 0 check(receivable_days >= 0),
  minimum_cents integer not null default 100 check(minimum_cents > 0),
  maximum_cents bigint,
  contracted boolean not null default false,
  reference_source text,
  valid_from timestamptz not null,
  valid_until timestamptz,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid references public.users(id),
  check(maximum_cents is null or maximum_cents >= minimum_cents),
  check(valid_until is null or valid_until > valid_from),
  unique(provider, method, installments, version)
);
create index if not exists payment_gateway_fee_active_idx
  on public.payment_gateway_fee_versions(provider,method,installments,valid_from desc)
  where enabled;

-- Reference only: public AbacatePay table consulted on 2026-11-03. It is disabled and
-- not contracted, so the router must reject it until an administrator records the agreement.
insert into public.payment_gateway_fee_versions
  (provider,method,installments,version,fixed_cents,percent_bps,split_per_recipient_cents,
   withdrawal_cents,transfer_cents,receivable_days,contracted,reference_source,valid_from,enabled)
values
  ('abacatepay','PIX',1,'public-2026-11-03',80,0,0,80,0,0,false,
   'https://www.abacatepay.com/pricing','2026-11-03T00:00:00Z',false)
on conflict(provider,method,installments,version) do nothing;

create table if not exists public.store_gateway_accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  provider text not null check(provider in ('asaas','abacatepay')),
  environment public.provider_environment not null,
  provider_account_id text,
  recipient_id text,
  status text not null default 'NOT_CREATED'
    check(status in ('NOT_CREATED','PENDING','APPROVED','REJECTED','BLOCKED','ERROR')),
  kyc_status text,
  split_enabled boolean not null default false,
  enabled boolean not null default false,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(company_id,provider,environment),
  unique(provider,environment,provider_account_id)
);
create index if not exists store_gateway_accounts_company_idx
  on public.store_gateway_accounts(company_id,provider,status);

create table if not exists public.payment_routing_decisions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  payment_id uuid references public.payments(id) on delete restrict,
  method text not null,
  installments smallint not null,
  amount_cents bigint not null check(amount_cents > 0),
  selected_provider text not null check(selected_provider in ('asaas','abacatepay')),
  economic_winner text not null check(economic_winner in ('asaas','abacatepay')),
  shadow_mode boolean not null,
  reason text not null,
  quotes jsonb not null,
  discarded_providers jsonb not null default '[]'::jsonb,
  estimated_savings_cents bigint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists payment_routing_decisions_order_idx
  on public.payment_routing_decisions(order_id,created_at desc);
create index if not exists payment_routing_decisions_metrics_idx
  on public.payment_routing_decisions(selected_provider,method,created_at desc);

create table if not exists public.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  payment_id uuid references public.payments(id) on delete restrict,
  routing_decision_id uuid references public.payment_routing_decisions(id) on delete restrict,
  provider text not null check(provider in ('asaas','abacatepay')),
  attempt_number integer not null check(attempt_number > 0),
  idempotency_key text not null,
  provider_payment_id text,
  status text not null default 'CREATING'
    check(status in ('CREATING','PENDING','PRESENTED','PAID','FAILED','CANCELLED','EXPIRED','INDETERMINATE')),
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(order_id,attempt_number),
  unique(provider,idempotency_key),
  unique(provider,provider_payment_id)
);
create unique index if not exists payment_attempts_one_active_idx on public.payment_attempts(order_id)
  where status in ('CREATING','PENDING','PRESENTED','INDETERMINATE');

-- provider_webhook_events already belongs to the provider-neutral financial core.
-- Extend it without replacing its payload, environment, attempts or status enum.
alter table public.provider_webhook_events add column if not exists payload_hash text;
alter table public.provider_webhook_events add column if not exists error_code text;
create index if not exists provider_webhook_events_status_idx
  on public.provider_webhook_events(provider,status,received_at);

create table if not exists public.payment_gateway_config_audit (
  id bigint generated always as identity primary key,
  table_name text not null,
  record_id text not null,
  operation text not null check(operation in ('INSERT','UPDATE','DELETE')),
  actor_id uuid,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);

create or replace function private.audit_payment_gateway_config() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.payment_gateway_config_audit(table_name,record_id,operation,actor_id,old_value,new_value)
  values(TG_TABLE_NAME,coalesce(new.id::text,old.id::text),TG_OP,(select auth.uid()),to_jsonb(old),to_jsonb(new));
  return coalesce(new,old);
end $$;
revoke all on function private.audit_payment_gateway_config() from public,anon,authenticated;

drop trigger if exists audit_payment_gateway_flags on public.payment_gateway_flags;
create trigger audit_payment_gateway_flags after insert or update or delete on public.payment_gateway_flags
for each row execute function private.audit_payment_gateway_config();
drop trigger if exists audit_payment_gateway_fees on public.payment_gateway_fee_versions;
create trigger audit_payment_gateway_fees after insert or update or delete on public.payment_gateway_fee_versions
for each row execute function private.audit_payment_gateway_config();
drop trigger if exists audit_store_gateway_accounts on public.store_gateway_accounts;
create trigger audit_store_gateway_accounts after insert or update or delete on public.store_gateway_accounts
for each row execute function private.audit_payment_gateway_config();

create or replace function private.prevent_payment_audit_mutation() returns trigger
language plpgsql set search_path='' as $$ begin raise exception 'Registro financeiro imutável'; end $$;
drop trigger if exists payment_routing_decisions_immutable on public.payment_routing_decisions;
create trigger payment_routing_decisions_immutable before update or delete on public.payment_routing_decisions
for each row execute function private.prevent_payment_audit_mutation();
drop trigger if exists payment_gateway_config_audit_immutable on public.payment_gateway_config_audit;
create trigger payment_gateway_config_audit_immutable before update or delete on public.payment_gateway_config_audit
for each row execute function private.prevent_payment_audit_mutation();

alter table public.payment_gateway_flags enable row level security;
alter table public.payment_gateway_fee_versions enable row level security;
alter table public.store_gateway_accounts enable row level security;
alter table public.payment_routing_decisions enable row level security;
alter table public.payment_attempts enable row level security;
alter table public.provider_webhook_events enable row level security;
alter table public.payment_gateway_config_audit enable row level security;

create policy payment_gateway_flags_admin on public.payment_gateway_flags for all to authenticated
  using(public.is_admin()) with check(public.is_admin());
create policy payment_gateway_fees_admin on public.payment_gateway_fee_versions for all to authenticated
  using(public.is_admin()) with check(public.is_admin());
create policy store_gateway_accounts_admin on public.store_gateway_accounts for all to authenticated
  using(public.is_admin()) with check(public.is_admin());
create policy store_gateway_accounts_owner_read on public.store_gateway_accounts for select to authenticated
  using(public.owns_company(company_id));
create policy payment_routing_decisions_admin on public.payment_routing_decisions for select to authenticated
  using(public.is_admin());
create policy payment_attempts_admin on public.payment_attempts for select to authenticated
  using(public.is_admin());
create policy provider_webhook_events_admin on public.provider_webhook_events for select to authenticated
  using(public.is_admin());
create policy payment_gateway_config_audit_admin on public.payment_gateway_config_audit for select to authenticated
  using(public.is_admin());

revoke all on public.payment_gateway_flags,public.payment_gateway_fee_versions,
  public.store_gateway_accounts,public.payment_routing_decisions,public.payment_attempts,
  public.provider_webhook_events,public.payment_gateway_config_audit from public,anon;
grant select,insert,update,delete on public.payment_gateway_flags,public.payment_gateway_fee_versions,
  public.store_gateway_accounts to authenticated;
grant select on public.payment_routing_decisions,public.payment_attempts,
  public.provider_webhook_events,public.payment_gateway_config_audit to authenticated;
grant usage,select on sequence public.payment_gateway_config_audit_id_seq to authenticated;

comment on table public.payment_gateway_flags is
  'Multigateway flags. Seeded disabled; shadow_mode remains true until explicit homologation.';
comment on table public.payment_gateway_fee_versions is
  'Versioned integer-cent provider costs. contracted=false rows are reference-only and ineligible.';
