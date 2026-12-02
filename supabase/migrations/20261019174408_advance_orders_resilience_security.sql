-- Pedidos antecipados, alertas duraveis e protecoes de despacho.
-- Migration aditiva: nao altera pedidos existentes nem executa estornos.

alter table public.companies
  add column if not exists accept_orders_outside_hours boolean not null default false,
  add column if not exists advance_order_first_alert_minutes integer not null default 10,
  add column if not exists advance_order_second_alert_minutes integer not null default 20,
  add column if not exists advance_order_critical_minutes integer not null default 30,
  add column if not exists advance_order_auto_cancel_minutes integer,
  add column if not exists advance_order_auto_cancel_enabled boolean not null default false;

alter table public.companies
  drop constraint if exists companies_advance_order_alert_order_check;
alter table public.companies
  add constraint companies_advance_order_alert_order_check check (
    advance_order_first_alert_minutes between 1 and 1440
    and advance_order_second_alert_minutes > advance_order_first_alert_minutes
    and advance_order_critical_minutes > advance_order_second_alert_minutes
    and (advance_order_auto_cancel_minutes is null
      or advance_order_auto_cancel_minutes > advance_order_critical_minutes)
  ) not valid;

alter table public.orders
  add column if not exists is_advance_order boolean not null default false,
  add column if not exists advance_consent_at timestamptz,
  add column if not exists advance_consent_version text,
  add column if not exists advance_consent_context jsonb,
  add column if not exists expected_store_open_at timestamptz,
  add column if not exists store_confirmation_started_at timestamptz,
  add column if not exists store_confirmation_alert_level smallint not null default 0,
  add column if not exists advance_resolution_status text not null default 'not_applicable',
  add column if not exists advance_resolved_at timestamptz;

alter table public.orders
  drop constraint if exists orders_advance_consent_check;
alter table public.orders
  add constraint orders_advance_consent_check check (
    not is_advance_order or (
      advance_consent_at is not null
      and nullif(btrim(advance_consent_version), '') is not null
      and expected_store_open_at is not null
      and advance_resolution_status in ('awaiting_opening', 'awaiting_confirmation', 'accepted', 'refused', 'critical_delay', 'cancellation_requested', 'refund_pending', 'refunded')
    )
  ) not valid;

create index if not exists idx_orders_advance_pending
  on public.orders (expected_store_open_at, store_confirmation_alert_level)
  where is_advance_order and advance_resolution_status in ('awaiting_opening', 'awaiting_confirmation', 'critical_delay');

create table if not exists public.order_operational_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  event_key text not null,
  event_type text not null,
  severity text not null default 'info' check (severity in ('info', 'warning', 'critical')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (order_id, event_key)
);

alter table public.order_operational_events enable row level security;
revoke all on public.order_operational_events from anon, authenticated;
grant select on public.order_operational_events to authenticated;
grant all on public.order_operational_events to service_role;

drop policy if exists order_operational_events_participant_read on public.order_operational_events;
create policy order_operational_events_participant_read
on public.order_operational_events for select to authenticated
using (exists (
  select 1 from public.orders o
  where o.id = order_id
    and (
      o.client_id = (select auth.uid())
      or o.courier_id in (select c.id from public.couriers c where c.user_id = (select auth.uid()))
      or o.company_id in (select c.id from public.companies c where c.owner_id = (select auth.uid()))
      or exists (select 1 from public.users u where u.id = (select auth.uid()) and u.user_type in ('admin', 'staff'))
    )
));

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create or replace function private.guard_advance_order()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_company public.companies%rowtype;
begin
  if new.is_advance_order and (tg_op = 'INSERT' or not old.is_advance_order) then
    select * into v_company from public.companies where id = new.company_id;
    if not found or v_company.status <> 'aprovado' or not v_company.accept_orders_outside_hours then
      raise exception 'ADVANCE_ORDER_NOT_ALLOWED' using errcode = 'P0001';
    end if;
    if new.advance_consent_at is null or nullif(btrim(new.advance_consent_version), '') is null then
      raise exception 'ADVANCE_ORDER_CONSENT_REQUIRED' using errcode = '23514';
    end if;
    new.advance_resolution_status := 'awaiting_opening';
  end if;

  if new.is_advance_order and new.status = 'accepted_by_store'
     and old.status is distinct from new.status then
    new.advance_resolution_status := 'accepted';
    new.advance_resolved_at := coalesce(new.advance_resolved_at, now());
  end if;

  if new.is_advance_order
     and (new.courier_id is distinct from old.courier_id or new.status in ('waiting_courier', 'out_for_delivery'))
     and new.advance_resolution_status <> 'accepted' then
    raise exception 'ADVANCE_ORDER_NOT_ACCEPTED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_advance_order on public.orders;
create trigger trg_guard_advance_order
before insert or update on public.orders
for each row execute function private.guard_advance_order();

revoke all on function private.guard_advance_order() from public, anon, authenticated;

create or replace function private.process_advance_order_alerts(
  p_now timestamptz default now(),
  p_batch_size integer default 250
)
returns table(order_id uuid, alert_level smallint, resolution_status text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_batch_size < 1 or p_batch_size > 1000 then
    raise exception 'INVALID_BATCH_SIZE' using errcode = '22023';
  end if;

  return query
  with candidates as (
    select o.id, o.store_confirmation_alert_level,
      case
        when p_now >= o.expected_store_open_at + make_interval(mins => c.advance_order_critical_minutes) then 3
        when p_now >= o.expected_store_open_at + make_interval(mins => c.advance_order_second_alert_minutes) then 2
        when p_now >= o.expected_store_open_at + make_interval(mins => c.advance_order_first_alert_minutes) then 1
        else 0
      end::smallint as target_level
    from public.orders o
    join public.companies c on c.id = o.company_id
    where o.is_advance_order
      and o.payment_status in ('paid', 'confirmed', 'received')
      and o.advance_resolution_status in ('awaiting_opening', 'awaiting_confirmation', 'critical_delay')
      and o.expected_store_open_at <= p_now
    order by o.expected_store_open_at
    for update of o skip locked
    limit p_batch_size
  ), changed as (
    update public.orders o set
      store_confirmation_started_at = coalesce(o.store_confirmation_started_at, o.expected_store_open_at),
      store_confirmation_alert_level = c.target_level,
      advance_resolution_status = case when c.target_level >= 3 then 'critical_delay' else 'awaiting_confirmation' end,
      updated_at = p_now
    from candidates c
    where o.id = c.id and c.target_level > o.store_confirmation_alert_level
    returning o.id, o.store_confirmation_alert_level, o.advance_resolution_status
  ), events as (
    insert into public.order_operational_events(order_id, event_key, event_type, severity, payload)
    select ch.id, 'advance-alert-' || ch.store_confirmation_alert_level,
      'advance_order_confirmation_delayed',
      case when ch.store_confirmation_alert_level >= 3 then 'critical' else 'warning' end,
      jsonb_build_object('alert_level', ch.store_confirmation_alert_level, 'processed_at', p_now)
    from changed ch
    on conflict (order_id, event_key) do nothing
  )
  select ch.id, ch.store_confirmation_alert_level, ch.advance_resolution_status from changed ch;
end;
$$;

revoke all on function private.process_advance_order_alerts(timestamptz, integer) from public, anon, authenticated;
grant execute on function private.process_advance_order_alerts(timestamptz, integer) to service_role;

comment on function private.process_advance_order_alerts is
  'Idempotent durable worker. Schedule from Supabase Cron/worker; notification delivery consumes order_operational_events.';

create table if not exists private.rate_limit_counters (
  scope text not null,
  subject_hash text not null,
  bucket_started_at timestamptz not null,
  request_count integer not null,
  primary key (scope, subject_hash, bucket_started_at)
);

create or replace function public.consume_rate_limit(
  p_scope text,
  p_subject_hash text,
  p_max_requests integer,
  p_window_seconds integer
)
returns table(allowed boolean, remaining integer, retry_after_seconds integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_bucket timestamptz;
  v_count integer;
begin
  if nullif(btrim(p_scope), '') is null or nullif(btrim(p_subject_hash), '') is null
     or p_max_requests < 1 or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'INVALID_RATE_LIMIT_ARGUMENTS' using errcode = '22023';
  end if;
  v_bucket := to_timestamp(floor(extract(epoch from v_now) / p_window_seconds) * p_window_seconds);

  insert into private.rate_limit_counters(scope, subject_hash, bucket_started_at, request_count)
  values (p_scope, p_subject_hash, v_bucket, 1)
  on conflict (scope, subject_hash, bucket_started_at)
  do update set request_count = private.rate_limit_counters.request_count + 1
  returning request_count into v_count;

  return query select
    v_count <= p_max_requests,
    greatest(0, p_max_requests - v_count),
    greatest(1, ceil(extract(epoch from (v_bucket + make_interval(secs => p_window_seconds) - v_now)))::integer);
end;
$$;

revoke all on function public.consume_rate_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, text, integer, integer) to service_role;
