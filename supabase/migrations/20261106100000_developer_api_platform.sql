begin;

alter table public.support_tickets
  add column if not exists category text not null default 'general';

alter table public.support_tickets drop constraint if exists support_tickets_category_check;
alter table public.support_tickets add constraint support_tickets_category_check
  check (category in ('general', 'developer_api_access'));

create table if not exists public.developer_apps (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null unique references public.companies(id) on delete cascade,
  owner_id uuid not null references public.users(id) on delete cascade,
  client_id text not null unique default ('ce_' || encode(extensions.gen_random_bytes(12), 'hex')),
  status text not null default 'active' check (status in ('active', 'suspended', 'revoked')),
  approved_ticket_id uuid unique references public.support_tickets(id) on delete set null,
  approved_by uuid references public.users(id) on delete set null,
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.developer_api_keys (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.developer_apps(id) on delete cascade,
  key_prefix text not null,
  key_hash text not null unique,
  last_four text not null,
  name text not null default 'Chave principal',
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz
);

create table if not exists public.developer_webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.developer_apps(id) on delete cascade,
  url text not null,
  description text not null default '',
  events text[] not null default array['order.created','order.updated']::text[],
  secret_version integer not null default 1 check (secret_version > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint developer_webhook_https check (url ~ '^https://')
);

create table if not exists public.developer_webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  endpoint_id uuid not null references public.developer_webhook_endpoints(id) on delete cascade,
  event_type text not null,
  aggregate_id uuid,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','processing','delivered','dead')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_response_status integer,
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.developer_api_request_logs (
  id bigint generated always as identity primary key,
  app_id uuid not null references public.developer_apps(id) on delete cascade,
  key_id uuid references public.developer_api_keys(id) on delete set null,
  method text not null,
  path text not null,
  response_status integer not null,
  request_id uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);

create index if not exists idx_developer_keys_app_active
  on public.developer_api_keys(app_id, created_at desc) where revoked_at is null;
create index if not exists idx_developer_webhooks_app
  on public.developer_webhook_endpoints(app_id, created_at desc);
create index if not exists idx_developer_deliveries_dispatch
  on public.developer_webhook_deliveries(status, next_attempt_at, created_at)
  where status in ('pending','processing');
create index if not exists idx_developer_api_logs_rate
  on public.developer_api_request_logs(key_id, created_at desc);
create index if not exists idx_support_tickets_category_status
  on public.support_tickets(category, status, created_at desc);

alter table public.developer_apps enable row level security;
alter table public.developer_api_keys enable row level security;
alter table public.developer_webhook_endpoints enable row level security;
alter table public.developer_webhook_deliveries enable row level security;
alter table public.developer_api_request_logs enable row level security;

revoke all on public.developer_apps from anon, authenticated;
revoke all on public.developer_api_keys from anon, authenticated;
revoke all on public.developer_webhook_endpoints from anon, authenticated;
revoke all on public.developer_webhook_deliveries from anon, authenticated;
revoke all on public.developer_api_request_logs from anon, authenticated;

-- Somente o service role acessa credenciais e filas. A interface usa a Edge Function.
grant all on public.developer_apps to service_role;
grant all on public.developer_api_keys to service_role;
grant all on public.developer_webhook_endpoints to service_role;
grant all on public.developer_webhook_deliveries to service_role;
grant all on public.developer_api_request_logs to service_role;
grant usage, select on sequence public.developer_api_request_logs_id_seq to service_role;

create or replace function public.enqueue_developer_webhook_event(
  p_company_id uuid,
  p_event_type text,
  p_aggregate_id uuid,
  p_payload jsonb
) returns void
language sql
security definer
set search_path = public
as $$
  insert into public.developer_webhook_deliveries(endpoint_id, event_type, aggregate_id, payload)
  select endpoint.id, p_event_type, p_aggregate_id,
    jsonb_build_object(
      'id', gen_random_uuid(),
      'type', p_event_type,
      'created_at', now(),
      'data', p_payload
    )
  from public.developer_webhook_endpoints endpoint
  join public.developer_apps app on app.id = endpoint.app_id
  where app.company_id = p_company_id
    and app.status = 'active'
    and endpoint.is_active
    and p_event_type = any(endpoint.events);
$$;
revoke all on function public.enqueue_developer_webhook_event(uuid,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.enqueue_developer_webhook_event(uuid,text,uuid,jsonb) to service_role;

create or replace function public.developer_orders_webhook_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  event_name text;
begin
  event_name := case when tg_op = 'INSERT' then 'order.created' else 'order.updated' end;
  perform public.enqueue_developer_webhook_event(
    new.company_id,
    event_name,
    new.id,
    jsonb_strip_nulls(jsonb_build_object(
      'id', new.id,
      'status', new.status,
      'payment_status', new.payment_status,
      'total_price', new.total_price,
      'created_at', new.created_at,
      'updated_at', new.updated_at
    ))
  );
  return new;
end;
$$;

drop trigger if exists developer_orders_webhook on public.orders;
create trigger developer_orders_webhook
after insert or update of status, payment_status, total_price on public.orders
for each row execute function public.developer_orders_webhook_trigger();

create or replace function public.developer_products_webhook_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.enqueue_developer_webhook_event(
    new.company_id,
    case when tg_op = 'INSERT' then 'product.created' else 'product.updated' end,
    new.id,
    jsonb_strip_nulls(jsonb_build_object(
      'id', new.id,
      'name', new.name,
      'price', new.price,
      'is_available', new.is_available,
      'stock', new.stock,
      'created_at', new.created_at
    ))
  );
  return new;
end;
$$;

drop trigger if exists developer_products_webhook on public.products;
create trigger developer_products_webhook
after insert or update of name, price, is_available, stock on public.products
for each row execute function public.developer_products_webhook_trigger();

create or replace function public.claim_developer_webhook_deliveries(p_limit integer default 25)
returns setof public.developer_webhook_deliveries
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.developer_webhook_deliveries
  set status = 'pending', next_attempt_at = now(), last_error = 'Execucao anterior interrompida', updated_at = now()
  where status = 'processing' and updated_at < now() - interval '5 minutes';

  return query
  with candidates as (
    select id
    from public.developer_webhook_deliveries
    where status = 'pending' and next_attempt_at <= now()
    order by created_at
    for update skip locked
    limit least(greatest(p_limit, 1), 100)
  )
  update public.developer_webhook_deliveries delivery
  set status = 'processing', attempts = attempts + 1, updated_at = now()
  from candidates
  where delivery.id = candidates.id
  returning delivery.*;
end;
$$;
revoke all on function public.claim_developer_webhook_deliveries(integer) from public, anon, authenticated;
grant execute on function public.claim_developer_webhook_deliveries(integer) to service_role;

commit;
