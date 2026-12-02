create table if not exists public.withdrawal_authorization_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'asaas',
  environment public.provider_environment not null,
  operation_type text not null check (operation_type in
    ('TRANSFER','BILL','PIX_QR_CODE','MOBILE_PHONE_RECHARGE','PIX_REFUND')),
  provider_operation_id text not null,
  request_fingerprint text not null,
  decision text not null check (decision in ('APPROVED','REFUSED')),
  reason text not null,
  matched_entity_type text,
  matched_entity_id uuid,
  amount numeric(14,2),
  payload_summary jsonb not null default '{}'::jsonb,
  delivery_count integer not null default 1,
  payload_mismatch_detected boolean not null default false,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique(provider, environment, operation_type, provider_operation_id)
);

create index if not exists withdrawal_authorization_decision_idx
  on public.withdrawal_authorization_events(environment, decision, first_seen_at desc);
create index if not exists withdrawal_authorization_entity_idx
  on public.withdrawal_authorization_events(matched_entity_type, matched_entity_id);

alter table public.withdrawal_authorization_events enable row level security;
revoke all on public.withdrawal_authorization_events from public, anon, authenticated;
grant all on public.withdrawal_authorization_events to service_role;

comment on table public.withdrawal_authorization_events is
  'Idempotent audit of Asaas withdrawal authorization decisions. Service-only; payload is minimized.';


