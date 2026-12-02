-- Criada manualmente porque o Supabase CLI nao esta instalado neste ambiente.
-- Eventos de split e reconciliacao permanecem service-only.
-- Compatibilidade com bancos em que a migration historica de cities foi marcada/aplicada
-- sem que city_id tenha permanecido no schema. O app continua usando city/state para UX,
-- enquanto city_id e a chave interna das operacoes municipais e do despacho.
alter table public.companies
  add column if not exists city_id uuid references public.cities(id);

alter table public.users
  add column if not exists city_id uuid references public.cities(id);

create index if not exists companies_city_id_idx on public.companies(city_id);
create index if not exists users_city_id_idx on public.users(city_id);

-- Backfill conservador: somente associa quando cidade/UF ja existem em public.cities.
-- LIMIT 1 evita falha em bancos legados que possam conter cidades duplicadas.
update public.companies c
set city_id = (
  select ci.id
  from public.cities ci
  where lower(trim(ci.name)) = lower(trim(c.city))
    and upper(trim(ci.state)) = upper(trim(c.state))
  order by ci.created_at nulls last, ci.id
  limit 1
)
where c.city_id is null
  and nullif(trim(c.city), '') is not null
  and nullif(trim(c.state), '') is not null
  and exists (
    select 1 from public.cities ci
    where lower(trim(ci.name)) = lower(trim(c.city))
      and upper(trim(ci.state)) = upper(trim(c.state))
  );

update public.users u
set city_id = (
  select ci.id
  from public.cities ci
  where lower(trim(ci.name)) = lower(trim(u.city))
    and upper(trim(ci.state)) = upper(trim(u.state))
  order by ci.created_at nulls last, ci.id
  limit 1
)
where u.city_id is null
  and nullif(trim(u.city), '') is not null
  and nullif(trim(u.state), '') is not null
  and exists (
    select 1 from public.cities ci
    where lower(trim(ci.name)) = lower(trim(u.city))
      and upper(trim(ci.state)) = upper(trim(u.state))
  );

-- Mantem city_id sincronizado em novos cadastros/edicoes sem remover os campos textuais.
create or replace function public.sync_city_id_from_text()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_city_id uuid;
begin
  -- Respeita um city_id explicitamente informado. Em UPDATE, se city/state mudarem,
  -- recalcula o vinculo para nao deixar a FK apontando para a cidade anterior.
  if new.city_id is not null and (
    tg_op = 'INSERT'
    or (new.city is not distinct from old.city and new.state is not distinct from old.state)
  ) then
    return new;
  end if;

  if nullif(trim(new.city), '') is null or nullif(trim(new.state), '') is null then
    if tg_op = 'UPDATE' and (new.city is distinct from old.city or new.state is distinct from old.state) then
      new.city_id := null;
    end if;
    return new;
  end if;

  select ci.id into v_city_id
  from public.cities ci
  where lower(trim(ci.name)) = lower(trim(new.city))
    and upper(trim(ci.state)) = upper(trim(new.state))
  order by ci.created_at nulls last, ci.id
  limit 1;

  new.city_id := v_city_id;
  return new;
end;
$$;

revoke all on function public.sync_city_id_from_text() from public, anon, authenticated;

drop trigger if exists companies_sync_city_id_from_text on public.companies;
create trigger companies_sync_city_id_from_text
before insert or update of city, state, city_id on public.companies
for each row execute function public.sync_city_id_from_text();

drop trigger if exists users_sync_city_id_from_text on public.users;
create trigger users_sync_city_id_from_text
before insert or update of city, state, city_id on public.users
for each row execute function public.sync_city_id_from_text();

alter table public.payment_allocations
  add column if not exists split_divergence_reason text,
  add column if not exists split_affected_participants jsonb not null default '[]'::jsonb,
  add column if not exists split_event_at timestamptz;

alter table public.delivery_requests drop constraint if exists delivery_requests_route_source_check;
alter table public.delivery_requests add constraint delivery_requests_route_source_check
  check (route_source in ('routing','estimate','fallback'));

create table if not exists public.financial_reconciliation_issues (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid references public.payments(id) on delete restrict,
  order_id uuid references public.orders(id) on delete restrict,
  provider_split_id text,
  issue_type text not null check (issue_type in ('SPLIT_DIVERGENCE','SPLIT_CANCELLED','AGGREGATE_MISMATCH')),
  status text not null default 'OPEN' check (status in ('OPEN','RESOLVED','IGNORED')),
  affected_participants jsonb not null default '[]'::jsonb,
  provider_payload jsonb not null default '{}'::jsonb,
  detected_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique(issue_type, provider_split_id)
);
alter table public.financial_reconciliation_issues enable row level security;
revoke all on public.financial_reconciliation_issues from public,anon,authenticated;
grant select,insert,update on public.financial_reconciliation_issues to service_role;
create index if not exists financial_reconciliation_issues_open_idx
  on public.financial_reconciliation_issues(status,detected_at desc);

create table if not exists public.provider_split_stat_snapshots (
  id uuid primary key default gen_random_uuid(),
  environment text not null check (environment in ('sandbox','production')),
  provider_payload jsonb not null,
  local_done_amount numeric(14,2) not null default 0,
  local_pending_amount numeric(14,2) not null default 0,
  has_mismatch boolean not null default false,
  captured_at timestamptz not null default now()
);
alter table public.provider_split_stat_snapshots enable row level security;
revoke all on public.provider_split_stat_snapshots from public,anon,authenticated;
grant select,insert on public.provider_split_stat_snapshots to service_role;

create or replace function public.apply_provider_split_event(
  p_provider_payment_id text, p_event_type text, p_split_id text, p_payload jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_payment record; v_allocation record; v_participants jsonb; v_next text;
begin
  select * into v_payment from public.payments where gateway_payment_id=p_provider_payment_id for update;
  if not found then raise exception 'PAYMENT_NOT_FOUND'; end if;
  select * into v_allocation from public.payment_allocations where payment_id=v_payment.id for update;
  if not found then raise exception 'ALLOCATION_NOT_FOUND'; end if;
  v_participants:=jsonb_build_array(
    jsonb_build_object('type','company','expected',v_allocation.company_gross_expected),
    jsonb_build_object('type','courier','expected',v_allocation.delivery_liability),
    jsonb_build_object('type','platform','expected',v_allocation.platform_fee_expected));
  v_next:=case p_event_type
    when 'PAYMENT_SPLIT_DIVERGENCE_BLOCK' then 'BLOCKED'
    when 'PAYMENT_SPLIT_DIVERGENCE_BLOCK_FINISHED' then 'CANCELLED'
    when 'PAYMENT_SPLIT_CANCELLED' then 'CANCELLED'
    when 'PAYMENT_SPLIT_DONE' then 'DONE' end;
  if v_next is null then raise exception 'UNSUPPORTED_SPLIT_EVENT'; end if;
  -- Eventos atrasados nao ressuscitam split cancelado/reembolsado.
  if v_allocation.provider_split_status in ('CANCELLED','REFUNDED') and v_next='DONE' then
    return jsonb_build_object('status','ignored_out_of_order','current',v_allocation.provider_split_status);
  end if;
  update public.payment_allocations set provider_split_id=coalesce(p_split_id,provider_split_id),
    provider_split_status=v_next, split_event_at=now(),
    split_divergence_reason=case when v_next in ('BLOCKED','CANCELLED') then coalesce(p_payload->>'reason',p_event_type) else null end,
    split_affected_participants=case when v_next in ('BLOCKED','CANCELLED') then v_participants else split_affected_participants end,
    updated_at=now() where id=v_allocation.id;
  if v_next in ('BLOCKED','CANCELLED') then
    insert into public.financial_reconciliation_issues(payment_id,order_id,provider_split_id,issue_type,affected_participants,provider_payload)
    values(v_payment.id,v_payment.order_id,coalesce(p_split_id,'payment:'||p_provider_payment_id),
      case when v_next='BLOCKED' then 'SPLIT_DIVERGENCE' else 'SPLIT_CANCELLED' end,v_participants,p_payload)
    on conflict(issue_type,provider_split_id) do update set provider_payload=excluded.provider_payload,detected_at=now();
  elsif v_next='DONE' then
    update public.financial_reconciliation_issues set status='RESOLVED',resolved_at=now()
      where payment_id=v_payment.id and status='OPEN' and issue_type='SPLIT_DIVERGENCE';
  end if;
  return jsonb_build_object('status','applied','splitStatus',v_next,'orderId',v_payment.order_id);
end $$;
revoke execute on function public.apply_provider_split_event(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.apply_provider_split_event(text,text,text,jsonb) to service_role;

create or replace function public.get_city_liquidity_metrics()
returns table(city_id uuid,city_name text,operation_active boolean,active_stores bigint,open_stores bigint,
  categories bigint,approved_couriers bigint,available_couriers bigint,orders_last_hour bigint,
  avg_acceptance_minutes numeric,avg_eta_minutes numeric,cancellation_rate numeric,
  late_deliveries bigint,completion_rate numeric,missing_metrics text[])
language sql security definer set search_path=public as $$
with city_base as (select c.id,c.name,coalesce(s.is_active,false) active from cities c left join city_operation_settings s on s.city_id=c.id),
stores as (select city_id,count(*) filter(where status='aprovado') active_stores,count(*) filter(where status='aprovado' and is_open) open_stores,count(distinct category) filter(where status='aprovado' and is_open) categories from companies group by city_id),
courier as (select u.city_id,count(*) filter(where c.approval_status='aprovado') approved,count(*) filter(where c.approval_status='aprovado' and c.availability_status='online') available from couriers c join users u on u.id=c.user_id where u.city_id is not null group by u.city_id),
ord as (select company_id,count(*) filter(where created_at>=now()-interval '1 hour') per_hour,count(*) filter(where status='cancelled') cancelled,count(*) filter(where status='delivered') completed,count(*) total from orders where created_at>=now()-interval '24 hours' group by company_id),
city_orders as (select c.city_id,sum(o.per_hour) per_hour,sum(o.cancelled) cancelled,sum(o.completed) completed,sum(o.total) total from companies c join ord o on o.company_id=c.id group by c.city_id),
delivery_metric as (select c.city_id,avg(extract(epoch from (d.created_at-o.created_at))/60) filter(where d.courier_id is not null) acceptance,null::numeric eta,0::bigint late from deliveries d join orders o on o.id=d.order_id join companies c on c.id=o.company_id where o.created_at>=now()-interval '24 hours' group by c.city_id)
select b.id,b.name,b.active,coalesce(s.active_stores,0),coalesce(s.open_stores,0),coalesce(s.categories,0),coalesce(c.approved,0),coalesce(c.available,0),coalesce(o.per_hour,0),round(d.acceptance::numeric,1),round(d.eta::numeric,1),case when o.total>0 then round(o.cancelled*100.0/o.total,1) end,coalesce(d.late,0),case when o.total>0 then round(o.completed*100.0/o.total,1) end,
  array_remove(array[case when d.acceptance is null then 'tempo_ate_aceite' end,case when d.eta is null then 'eta' end,case when o.total is null or o.total=0 then 'taxas_sem_amostra_24h' end],null)
from city_base b left join stores s on s.city_id=b.id left join courier c on c.city_id=b.id left join city_orders o on o.city_id=b.id left join delivery_metric d on d.city_id=b.id;
$$;
revoke execute on function public.get_city_liquidity_metrics() from public,anon,authenticated;
grant execute on function public.get_city_liquidity_metrics() to service_role;

