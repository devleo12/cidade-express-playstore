-- Conexoes de saida: o Cidade Express passa a consumir APIs de parceiros.
-- Credenciais nunca ficam acessiveis pelo Data API; somente Edge Functions com
-- service_role podem ler ou alterar estas tabelas.

create table if not exists public.external_integration_connections (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  provider text not null check (provider in ('comzyra')),
  status text not null default 'active' check (status in ('active','error','disconnected')),
  external_account_id text,
  external_account_name text,
  external_credential_ciphertext text,
  external_credential_iv text,
  external_key_id text,
  scopes text[] not null default '{}',
  connected_by uuid not null references public.users(id) on delete cascade,
  connected_at timestamptz not null default now(),
  disconnected_at timestamptz,
  last_checked_at timestamptz,
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists external_integration_active_provider_idx
  on public.external_integration_connections(company_id, provider)
  where status <> 'disconnected';

create table if not exists public.external_integration_states (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  provider text not null check (provider in ('comzyra')),
  state_hash text not null unique,
  code_verifier text not null,
  return_path text not null default '/business/integrations',
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists external_integration_states_expiry_idx
  on public.external_integration_states(expires_at)
  where consumed_at is null;

alter table public.external_integration_connections enable row level security;
alter table public.external_integration_states enable row level security;

revoke all on public.external_integration_connections from anon, authenticated;
revoke all on public.external_integration_states from anon, authenticated;
grant all on public.external_integration_connections to service_role;
grant all on public.external_integration_states to service_role;

comment on table public.external_integration_connections is
  'Conexoes de API de saida; credenciais cifradas e acesso exclusivo do backend.';
comment on table public.external_integration_states is
  'Estados PKCE descartaveis usados no login de aplicativos parceiros.';
