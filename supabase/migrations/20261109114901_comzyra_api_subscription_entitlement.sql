-- Assinatura mensal do módulo Comzyra API. Esta migração não altera conexões
-- existentes: elas permanecem armazenadas, mas o uso passa a exigir pagamento.

create table if not exists public.comzyra_api_subscriptions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null unique references public.companies(id) on delete cascade,
  provider text not null default 'mercadopago' check (provider = 'mercadopago'),
  amount_cents integer not null default 6300 check (amount_cents = 6300),
  currency text not null default 'BRL' check (currency = 'BRL'),
  status text not null default 'pending' check (status in ('pending','authorized','paused','past_due','cancelled')),
  checkout_attempt_id uuid not null default gen_random_uuid(),
  mp_preapproval_id text unique,
  checkout_url text,
  last_authorized_payment_id text unique,
  last_payment_status text,
  last_payment_at timestamptz,
  paid_through timestamptz,
  next_payment_at timestamptz,
  cancelled_at timestamptz,
  provider_payload jsonb not null default '{}'::jsonb check (jsonb_typeof(provider_payload) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists comzyra_api_subscriptions_entitlement_idx
  on public.comzyra_api_subscriptions(company_id, paid_through)
  where status = 'authorized';

alter table public.comzyra_api_subscriptions enable row level security;

drop policy if exists comzyra_api_subscription_owner_read on public.comzyra_api_subscriptions;
create policy comzyra_api_subscription_owner_read
on public.comzyra_api_subscriptions for select to authenticated
using (exists (
  select 1 from public.companies c
  where c.id = company_id and c.owner_id = (select auth.uid())
));

revoke all on public.comzyra_api_subscriptions from anon, authenticated;
grant select on public.comzyra_api_subscriptions to authenticated;
grant all on public.comzyra_api_subscriptions to service_role;

create or replace function public.ce_has_comzyra_api_access(p_company_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.comzyra_api_subscriptions s
    join public.companies c on c.id = s.company_id
    where s.company_id = p_company_id
      and c.owner_id = (select auth.uid())
      and s.status = 'authorized'
      and s.last_payment_status = 'approved'
      and s.paid_through > now()
  );
$$;

revoke all on function public.ce_has_comzyra_api_access(uuid) from public, anon;
grant execute on function public.ce_has_comzyra_api_access(uuid) to authenticated, service_role;

comment on table public.comzyra_api_subscriptions is
  'Entitlement mensal do conector Comzyra; acesso somente com cobrança de R$ 63 aprovada e vigente.';

-- Conexões anteriores não recebem acesso gratuito por compatibilidade. A
-- credencial é preservada somente para revogação; após assinar, a loja refaz
-- o login e recebe uma chave limitada à vigência paga.
update public.external_integration_connections
set status = 'error',
    last_error = 'Assinatura mensal do módulo API necessária',
    updated_at = now()
where provider = 'comzyra' and status = 'active';
