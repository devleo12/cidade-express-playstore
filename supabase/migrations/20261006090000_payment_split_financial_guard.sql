-- Financial Guard para autorizacao de liquidacao de PAYMENT_SPLIT.
-- Observation mode nunca cria saldo, ledger, notificacao ou repasse.
create table if not exists public.payment_split_authorization_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'asaas',
  environment text not null check (environment in ('sandbox','production')),
  provider_split_id text not null,
  provider_payment_id text,
  payment_id uuid references public.payments(id) on delete restrict,
  order_id uuid references public.orders(id) on delete restrict,
  request_fingerprint text not null,
  classification text not null check (classification in
    ('MATCH','MISMATCH','UNKNOWN_REFERENCE','DUPLICATE','INVALID_DESTINATION','INVALID_PAYLOAD')),
  decision text not null check (decision in ('APPROVED','REFUSED')),
  observation_mode boolean not null default true,
  expected_amount numeric(14,2),
  received_amount numeric(14,2),
  expected_wallet_id text,
  received_wallet_id text,
  origin_account_id text,
  destination_account_id text,
  external_reference text,
  provider_status text,
  reasons jsonb not null default '[]'::jsonb,
  delivery_count integer not null default 1,
  payload_mismatch_detected boolean not null default false,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique(provider, environment, provider_split_id)
);

alter table public.payment_split_authorization_events enable row level security;
revoke all on public.payment_split_authorization_events from public, anon, authenticated;
grant select, insert, update on public.payment_split_authorization_events to service_role;
create index if not exists payment_split_authorization_payment_idx
  on public.payment_split_authorization_events(provider_payment_id, first_seen_at desc);

alter table public.financial_reconciliation_issues drop constraint if exists financial_reconciliation_issues_issue_type_check;
alter table public.financial_reconciliation_issues add constraint financial_reconciliation_issues_issue_type_check
  check (issue_type in ('SPLIT_DIVERGENCE','SPLIT_CANCELLED','AGGREGATE_MISMATCH','SPLIT_AUTHORIZATION_MISMATCH'));

comment on table public.payment_split_authorization_events is
  'Auditoria idempotente e minimizada do Financial Guard para PAYMENT_SPLIT; service-only.';
