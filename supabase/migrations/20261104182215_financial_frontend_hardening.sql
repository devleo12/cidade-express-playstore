-- Financial writes must be canonicalized by the database. The browser may
-- request an operation, but it is never the source of truth for prices,
-- payment state, settlement values or wallet balances.

create or replace function private.guard_order_financial_fields()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public, private
as $$
begin
  if pg_trigger_depth() = 1 and coalesce(auth.jwt() ->> 'role', '') in ('anon', 'authenticated') then
    if new.client_id is distinct from old.client_id
      or new.company_id is distinct from old.company_id
      or new.total_price is distinct from old.total_price
      or new.delivery_fee is distinct from old.delivery_fee
      or new.payment_status is distinct from old.payment_status
      or new.payment_method is distinct from old.payment_method
      or new.coupon_id is distinct from old.coupon_id
      or new.discount_amount is distinct from old.discount_amount
      or new.subtotal_products is distinct from old.subtotal_products
      or new.platform_fee is distinct from old.platform_fee
      or new.discount is distinct from old.discount
      or new.additional_fee is distinct from old.additional_fee
      or new.gross_total is distinct from old.gross_total
      or new.provider_fee is distinct from old.provider_fee
      or new.store_net is distinct from old.store_net
      or new.platform_net is distinct from old.platform_net
      or new.courier_net is distinct from old.courier_net
      or new.refund_total is distinct from old.refund_total
      or new.fulfillment_type is distinct from old.fulfillment_type
    then
      raise exception using errcode = '42501', message = 'Campos financeiros do pedido só podem ser alterados pelo servidor.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_order_financial_fields on public.orders;
create trigger guard_order_financial_fields
before update on public.orders
for each row execute function private.guard_order_financial_fields();

create or replace function private.sync_cancelled_order_payment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from new.status
     and new.payment_status in ('pending', 'overdue') then
    update public.orders set payment_status = 'cancelled' where id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists sync_cancelled_order_payment on public.orders;
create trigger sync_cancelled_order_payment
after update of status on public.orders
for each row execute function private.sync_cancelled_order_payment();

update public.orders
set payment_status = 'cancelled'
where status = 'cancelled' and payment_status in ('pending', 'overdue')
  and not exists (
    select 1 from public.payments p
    where p.order_id = orders.id and p.status in ('paid', 'confirmed', 'received')
  );

create or replace function private.canonicalize_order_insert()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public, private
as $$
declare
  minimum_delivery numeric := 0;
begin
  if coalesce(auth.jwt() ->> 'role', '') = 'authenticated' then
    new.client_id := auth.uid();
    new.status := 'pending';
    new.payment_status := 'pending';
    new.subtotal_products := 0;
    new.platform_fee := 0;
    new.discount := 0;
    new.additional_fee := 0;
    new.gross_total := 0;
    new.provider_fee := 0;
    new.store_net := null;
    new.platform_net := null;
    new.courier_net := null;
    new.refund_total := 0;
    if new.fulfillment_type in ('pickup', 'service') then
      new.delivery_fee := 0;
    else
      select greatest(coalesce(base_delivery_fee, 0), coalesce(delivery_minimum_fee, 0))
        into minimum_delivery from public.platform_settings order by created_at desc limit 1;
      if coalesce(new.delivery_fee, 0) < coalesce(minimum_delivery, 0) then
        raise exception using errcode = '22023', message = 'Taxa de entrega abaixo do mínimo calculado pelo servidor.';
      end if;
    end if;
    new.total_price := coalesce(new.delivery_fee, 0);
  end if;
  return new;
end;
$$;

drop trigger if exists canonicalize_order_insert on public.orders;
create trigger canonicalize_order_insert
before insert on public.orders
for each row execute function private.canonicalize_order_insert();

create or replace function private.canonicalize_order_item()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public, private
as $$
declare
  product_row public.products%rowtype;
  order_company uuid;
  variation_adjustment numeric := 0;
  addon_total numeric := 0;
  requested_addons integer := 0;
  matched_addons integer := 0;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' then return new; end if;
  if new.quantity is null or new.quantity < 1 or new.quantity > 100 then
    raise exception using errcode = '22023', message = 'Quantidade inválida.';
  end if;

  select * into product_row from public.products where id = new.product_id and is_available = true;
  select company_id into order_company from public.orders where id = new.order_id and client_id = auth.uid();
  if product_row.id is null or order_company is null or product_row.company_id <> order_company then
    raise exception using errcode = '42501', message = 'Produto inválido para este pedido.';
  end if;
  if product_row.item_type <> 'service' and coalesce(product_row.stock, 0) < new.quantity then
    raise exception using errcode = '23514', message = 'Estoque insuficiente.';
  end if;

  if new.variation_id is not null then
    select price_adjustment into variation_adjustment
      from public.product_variations
      where id = new.variation_id and product_id = new.product_id and is_available = true;
    if variation_adjustment is null then
      raise exception using errcode = '22023', message = 'Variação inválida ou indisponível.';
    end if;
  end if;

  if jsonb_typeof(coalesce(new.addons, '[]'::jsonb)) <> 'array' then
    raise exception using errcode = '22023', message = 'Adicionais inválidos.';
  end if;
  select count(*) into requested_addons from jsonb_array_elements(coalesce(new.addons, '[]'::jsonb));
  select count(*), coalesce(sum(a.price), 0)
    into matched_addons, addon_total
    from public.product_addons a
    where a.product_id = new.product_id and a.is_available = true
      and a.id in (
        select distinct (value ->> 'id')::uuid
        from jsonb_array_elements(coalesce(new.addons, '[]'::jsonb))
        where value ? 'id' and (value ->> 'id') ~* '^[0-9a-f-]{36}$'
      );
  if matched_addons <> requested_addons then
    raise exception using errcode = '22023', message = 'Um ou mais adicionais são inválidos ou indisponíveis.';
  end if;
  new.price := round((product_row.price + coalesce(variation_adjustment, 0) + addon_total)::numeric, 2);
  return new;
end;
$$;

drop trigger if exists canonicalize_order_item on public.order_items;
create trigger canonicalize_order_item
before insert on public.order_items
for each row execute function private.canonicalize_order_item();

create or replace function private.recalculate_order_total()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  target_order uuid := coalesce(new.order_id, old.order_id);
  subtotal numeric;
begin
  select coalesce(sum(price * quantity), 0) into subtotal
    from public.order_items where order_id = target_order;
  update public.orders
    set subtotal_products = subtotal,
        total_price = round((subtotal + coalesce(delivery_fee, 0) - coalesce(discount_amount, 0))::numeric, 2)
    where id = target_order and payment_status = 'pending';
  return coalesce(new, old);
end;
$$;

drop trigger if exists recalculate_order_total on public.order_items;
create trigger recalculate_order_total
after insert or update or delete on public.order_items
for each row execute function private.recalculate_order_total();

-- Withdrawal state changes are now exclusively performed by Edge Functions.
revoke insert, update, delete, truncate, references, trigger on public.withdrawals from authenticated, anon;
revoke insert, update, delete, truncate, references, trigger on public.payments from authenticated, anon;
revoke insert, update, delete, truncate, references, trigger on public.wallets from authenticated, anon;
revoke insert, update, delete, truncate, references, trigger on public.wallet_transactions from authenticated, anon;
revoke all on public.webhook_events from anon;

-- Remove mutable search paths from legacy public functions flagged by the
-- database advisor while preserving their existing resolution through public.
do $$
declare fn record;
begin
  for fn in
    select p.oid::regprocedure as signature
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'increment_coupon_usage','create_courier_profile','create_user_wallet',
        'create_company_profile','update_company_rating','update_courier_rating',
        'validate_cnpj','check_company_cnpj','register_fraud','is_user_fraud_blocked',
        'calculate_distance','get_last_user_session','check_state_change',
        'check_device_change','try_create_unique_index','drop_all_policies',
        'touch_updated_at','sync_courier_legacy_status'
      )
  loop
    execute format('alter function %s set search_path = pg_catalog, public', fn.signature);
  end loop;
end $$;
