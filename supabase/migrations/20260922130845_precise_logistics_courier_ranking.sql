alter table public.users
  add column if not exists location_accuracy_m numeric,
  add column if not exists location_updated_at timestamptz;

alter table public.couriers
  add column if not exists location_accuracy_m numeric,
  add column if not exists location_updated_at timestamptz,
  add column if not exists active_delivery_limit integer not null default 3,
  add column if not exists on_time_deliveries integer not null default 0,
  add column if not exists late_deliveries integer not null default 0,
  add column if not exists punctuality_score numeric(5,2) not null default 100;

alter table public.couriers drop constraint if exists couriers_active_delivery_limit_check;
alter table public.couriers add constraint couriers_active_delivery_limit_check
  check (active_delivery_limit between 1 and 5);

alter table public.orders
  add column if not exists estimated_delivery_minutes integer not null default 45,
  add column if not exists delivery_due_at timestamptz,
  add column if not exists delivered_at timestamptz,
  add column if not exists delivery_delay_minutes integer;

create index if not exists orders_courier_active_route_idx
  on public.orders (courier_id, delivery_due_at)
  where status in ('on_delivery', 'picked_up');

create or replace function public.record_delivery_performance()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_delay integer;
begin
  if new.status = 'delivered' and old.status is distinct from 'delivered' then
    new.delivered_at := coalesce(new.delivered_at, now());
    v_delay := greatest(0, floor(extract(epoch from
      (new.delivered_at - coalesce(new.delivery_due_at, new.delivered_at))) / 60)::integer);
    new.delivery_delay_minutes := v_delay;

    if new.courier_id is not null then
      update public.couriers
      set on_time_deliveries = on_time_deliveries + case when v_delay = 0 then 1 else 0 end,
          late_deliveries = late_deliveries + case when v_delay > 0 then 1 else 0 end,
          punctuality_score = round(
            100.0 * (on_time_deliveries + case when v_delay = 0 then 1 else 0 end)
            / greatest(1, on_time_deliveries + late_deliveries + 1), 2
          )
      where id = new.courier_id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_record_delivery_performance on public.orders;
create trigger trg_record_delivery_performance
before update of status on public.orders
for each row execute function public.record_delivery_performance();

revoke all on function public.record_delivery_performance() from public, anon, authenticated;

