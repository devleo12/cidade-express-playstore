-- Snapshot financeiro por cobranca. A tabela nao substitui o ledger; registra
-- a regra economica enviada ao Asaas e os valores conciliados do provedor.
create table if not exists public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete restrict,
  order_id uuid not null references public.orders(id) on delete restrict,
  delivery_payer text not null check (delivery_payer in ('client','company')),
  charged_amount numeric(14,2) not null check (charged_amount > 0),
  products_amount numeric(14,2) not null check (products_amount >= 0),
  delivery_liability numeric(14,2) not null check (delivery_liability >= 0),
  platform_fee_expected numeric(14,2) not null check (platform_fee_expected >= 0),
  company_gross_expected numeric(14,2) not null check (company_gross_expected >= 0),
  company_split_percent numeric(9,4) not null check (company_split_percent >= 0 and company_split_percent <= 100),
  provider_net_amount numeric(14,2),
  provider_fee_amount numeric(14,2),
  company_split_actual numeric(14,2),
  status text not null default 'CREATED' check (status in ('CREATED','CONFIRMED','REFUNDED','CHARGEBACK')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(payment_id), unique(order_id)
);

alter table public.payment_allocations enable row level security;
revoke all on public.payment_allocations from public, anon, authenticated;
grant select, insert, update on public.payment_allocations to service_role;

create index if not exists payment_allocations_order_idx on public.payment_allocations(order_id);

comment on table public.payment_allocations is
  'Snapshot server-side da alocacao economica; valores monetarios usam centavos/numeric(14,2).';

