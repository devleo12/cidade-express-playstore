-- Disable obsolete financial entry points that bypass the current provider-
-- verified payment flow. No browser role may execute these functions.
revoke execute on function public.process_order_payment(uuid) from public, anon, authenticated;
revoke execute on function public.increment_coupon_usage(uuid) from public, anon, authenticated;

-- Coupon validation is an authenticated UI helper. Anonymous callers and the
-- implicit PUBLIC grant must not use caller-selected user ids.
revoke execute on function public.validate_coupon(text, uuid, numeric, uuid) from public, anon;
grant execute on function public.validate_coupon(text, uuid, numeric, uuid) to authenticated;

-- Trigger functions are invoked by Postgres triggers and never need to be RPCs.
do $$
declare fn record;
begin
  for fn in
    select p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prorettype = 'pg_catalog.trigger'::regtype
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', fn.signature);
  end loop;
end $$;

-- A paid/cancelled/in-progress order is immutable as a basket. This prevents
-- appending items after payment and prevents stock depletion through old carts.
create or replace function private.guard_order_item_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target_order uuid := coalesce(new.order_id, old.order_id);
  order_owner uuid;
  order_status text;
  order_payment_status text;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'authenticated' then
    return coalesce(new, old);
  end if;

  select o.client_id, o.status, o.payment_status
    into order_owner, order_status, order_payment_status
    from public.orders o
    where o.id = target_order;

  if order_owner is distinct from (select auth.uid())
     or order_status <> 'pending'
     or order_payment_status <> 'pending' then
    raise exception using errcode = '42501',
      message = 'Os itens só podem ser alterados antes do pagamento.';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists guard_order_item_mutation on public.order_items;
create trigger guard_order_item_mutation
before insert or update or delete on public.order_items
for each row execute function private.guard_order_item_mutation();

drop policy if exists order_items_insert on public.order_items;
create policy order_items_insert on public.order_items
for insert to authenticated
with check (
  exists (
    select 1 from public.orders o
    where o.id = order_items.order_id
      and o.client_id = (select auth.uid())
      and o.status = 'pending'
      and o.payment_status = 'pending'
  )
);
