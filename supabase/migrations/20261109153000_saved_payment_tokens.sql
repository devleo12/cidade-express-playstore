-- Saved Asaas token only; never persist PAN, expiry security code (CVV) or cardholder payment credentials.
create table if not exists public.ce_saved_payment_cards (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 asaas_customer_id text not null,
 token text not null,
 brand text not null default 'Cartão',
 last4 text not null check (last4 ~ '^[0-9]{4}$'),
 expiry_month text not null check (expiry_month ~ '^(0[1-9]|1[0-2])$'),
 expiry_year text not null,
 created_at timestamptz not null default now(),
 unique(user_id,asaas_customer_id,token)
);
create index if not exists ce_saved_payment_cards_owner_idx on public.ce_saved_payment_cards(user_id);
alter table public.ce_saved_payment_cards enable row level security;
revoke all on public.ce_saved_payment_cards from anon,authenticated,public;
grant select,insert,delete on public.ce_saved_payment_cards to service_role;
-- All reads/writes go via authenticated, ownership-checked Edge Functions.
