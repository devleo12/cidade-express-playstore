alter table public.orders
  add column if not exists fulfillment_type text not null default 'delivery',
  add column if not exists service_completed_at timestamptz;

alter table public.orders
  drop constraint if exists orders_fulfillment_type_check;

alter table public.orders
  add constraint orders_fulfillment_type_check
  check (fulfillment_type in ('delivery', 'service'));

create or replace function public.enforce_order_fulfillment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.fulfillment_type = 'service' then
    new.delivery_fee := 0;
    if new.courier_id is not null then
      raise exception 'Contratacao de servico nao pode ter entregador';
    end if;
    if new.status in ('waiting_courier', 'on_delivery', 'picked_up') then
      raise exception 'Contratacao de servico nao usa fluxo de entrega';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_order_fulfillment() from public, anon, authenticated;

drop trigger if exists enforce_order_fulfillment_trigger on public.orders;
create trigger enforce_order_fulfillment_trigger
before insert or update on public.orders
for each row execute function public.enforce_order_fulfillment();

comment on column public.orders.fulfillment_type is
  'delivery para produtos fisicos; service para contratacoes sem entregador.';

