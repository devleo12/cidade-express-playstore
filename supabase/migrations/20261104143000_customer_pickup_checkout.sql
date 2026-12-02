-- Retirada pelo cliente: sem frete, pagamento online ou no local e entrega por código.

alter table public.orders drop constraint if exists orders_fulfillment_type_check;
alter table public.orders add constraint orders_fulfillment_type_check
  check (fulfillment_type in ('delivery','pickup','service'));

alter table public.orders add column if not exists customer_pickup_code varchar(6);
alter table public.orders add column if not exists customer_pickup_verified_at timestamptz;

revoke select (customer_pickup_code) on public.orders from anon, authenticated;

create or replace function public.enforce_order_fulfillment()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.fulfillment_type = 'service' then
    new.delivery_fee := 0;
    if new.courier_id is not null then raise exception 'Contratação de serviço não pode ter entregador'; end if;
    if new.status in ('waiting_courier','on_delivery','picked_up') then raise exception 'Contratação de serviço não usa fluxo de entrega'; end if;
  elsif new.fulfillment_type = 'pickup' then
    new.delivery_fee := 0;
    new.courier_id := null;
    new.delivery_address := null;
    new.delivery_street := null; new.delivery_number := null; new.delivery_complement := null;
    new.delivery_neighborhood := null; new.delivery_postal_code := null;
    new.delivery_latitude := null; new.delivery_longitude := null;
    new.delivery_geocode_source := null; new.delivery_geocode_verified_at := null;
    new.delivery_due_at := null;
    if new.status in ('waiting_courier','on_delivery','picked_up') then
      raise exception 'Retirada no local não usa fluxo de entregador';
    end if;
    if tg_op = 'INSERT' and new.customer_pickup_code is null then
      new.customer_pickup_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_order_fulfillment() from public, anon, authenticated;

create or replace function private.require_paid_order_for_fulfillment()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and old.status = 'cancelled' and new.status <> 'cancelled' then
    raise exception 'Pedido cancelado não pode voltar ao fluxo' using errcode = '23514';
  end if;
  if new.status in ('accepted_by_store','preparing','ready','waiting_courier','picked_up','on_delivery','delivered')
     and new.payment_status is distinct from 'paid'
     and not (new.payment_status = 'pending' and new.payment_method in ('card_on_delivery','cash_on_delivery')) then
    raise exception 'Pedido precisa de pagamento confirmado ou pagamento presencial selecionado para avançar' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function private.guard_delivery_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is not distinct from old.status or new.fulfillment_type = 'service' then return new; end if;
  if new.fulfillment_type = 'pickup' then
    if new.status in ('waiting_courier','on_delivery','picked_up') then
      raise exception 'Retirada no local não usa fluxo de entregador';
    end if;
    if new.status = 'delivered' and new.customer_pickup_verified_at is null then
      raise exception 'Retirada precisa ser confirmada com o código do cliente';
    end if;
    return new;
  end if;
  if new.status = 'picked_up' and not exists (
    select 1 from public.deliveries where order_id = new.id and pickup_code_verified = true
  ) then raise exception 'Coleta precisa ser confirmada pela loja'; end if;
  if new.status = 'delivered' and not exists (
    select 1 from public.deliveries where order_id = new.id and pickup_code_verified = true and delivery_code_verified = true
  ) then raise exception 'Entrega precisa ser confirmada com o código do cliente'; end if;
  return new;
end;
$$;

create or replace function public.ce_enable_pay_on_delivery(p_order_id uuid, p_change_for numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_order public.orders%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'Autenticação necessária'; end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.client_id is distinct from (select auth.uid()) then raise exception 'Pedido não encontrado'; end if;
  if v_order.fulfillment_type not in ('delivery','pickup') or v_order.payment_method not in ('card_on_delivery','cash_on_delivery') then
    raise exception 'Pagamento presencial indisponível para este pedido'; end if;
  if p_change_for is not null and (v_order.payment_method <> 'cash_on_delivery' or p_change_for < v_order.total_price or p_change_for > 1000000) then
    raise exception 'Valor de troco inválido'; end if;
  if v_order.status not in ('pending','paid') or v_order.payment_status <> 'pending' then
    raise exception 'Pedido não está aguardando pagamento presencial'; end if;
  insert into public.ce_offline_payments(order_id,company_id,method,amount,change_for)
  values(v_order.id,v_order.company_id,v_order.payment_method,v_order.total_price,p_change_for)
  on conflict(order_id) do update set change_for=excluded.change_for where public.ce_offline_payments.status='pending';
  update public.orders set status='paid' where id=v_order.id and status='pending';
  return jsonb_build_object('success',true,'status','awaiting_payment_on_receipt','order_id',p_order_id,'fulfillment_type',v_order.fulfillment_type);
end;
$$;
revoke all on function public.ce_enable_pay_on_delivery(uuid,numeric) from public,anon;
grant execute on function public.ce_enable_pay_on_delivery(uuid,numeric) to authenticated;

create or replace function public.ce_enable_pay_on_delivery(p_order_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select public.ce_enable_pay_on_delivery(p_order_id, null::numeric)
$$;
revoke all on function public.ce_enable_pay_on_delivery(uuid) from public,anon;
grant execute on function public.ce_enable_pay_on_delivery(uuid) to authenticated;

create or replace function public.ce_select_pay_on_delivery(p_order_id uuid,p_method text,p_change_for numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_order public.orders%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'Autenticação necessária'; end if;
  if p_method is null or p_method not in ('cash_on_delivery','card_on_delivery') then raise exception 'Forma de pagamento inválida'; end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.client_id is distinct from (select auth.uid()) then raise exception 'Pedido não encontrado'; end if;
  if v_order.status <> 'pending' or v_order.payment_status <> 'pending' or v_order.fulfillment_type not in ('delivery','pickup') then
    raise exception 'Pedido não permite alterar forma de pagamento'; end if;
  if exists(select 1 from public.payments where order_id=p_order_id) then
    raise exception 'Este pedido já possui cobrança online. Não é possível alterar o método sem cancelar e conciliar a cobrança.'; end if;
  if p_change_for is not null and (p_method <> 'cash_on_delivery' or p_change_for < v_order.total_price or p_change_for > 1000000) then
    raise exception 'Valor para troco inválido'; end if;
  update public.orders set payment_method=p_method,status='paid',updated_at=now() where id=p_order_id;
  insert into public.ce_offline_payments(order_id,company_id,method,amount,change_for)
  values(p_order_id,v_order.company_id,p_method,v_order.total_price,p_change_for)
  on conflict(order_id) do update set method=excluded.method,change_for=excluded.change_for,updated_at=now()
  where public.ce_offline_payments.status='pending';
  return jsonb_build_object('success',true,'status','awaiting_payment_on_receipt','order_id',p_order_id,'payment_method',p_method,'fulfillment_type',v_order.fulfillment_type);
end;
$$;
revoke all on function public.ce_select_pay_on_delivery(uuid,text,numeric) from public,anon;
grant execute on function public.ce_select_pay_on_delivery(uuid,text,numeric) to authenticated;

create or replace function public.get_customer_pickup_code(p_order_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_order public.orders%rowtype;
begin
  if auth.uid() is null then return null; end if;
  select * into v_order from public.orders where id=p_order_id;
  if not found or v_order.client_id is distinct from auth.uid() or v_order.fulfillment_type <> 'pickup'
     or v_order.status <> 'ready' or v_order.customer_pickup_verified_at is not null then return null; end if;
  return v_order.customer_pickup_code;
end;
$$;
revoke all on function public.get_customer_pickup_code(uuid) from public,anon;
grant execute on function public.get_customer_pickup_code(uuid) to authenticated;

create or replace function public.confirm_customer_pickup(p_order_id uuid,p_code text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_order public.orders%rowtype; v_owner uuid;
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.fulfillment_type <> 'pickup' or not (public.owns_company(v_order.company_id) or public.is_admin()) then
    raise exception 'Pedido de retirada não encontrado ou sem permissão'; end if;
  if v_order.status <> 'ready' or v_order.customer_pickup_verified_at is not null then
    raise exception 'Pedido ainda não está pronto ou já foi retirado'; end if;
  if p_code !~ '^\d{6}$' or v_order.customer_pickup_code is distinct from p_code then return false; end if;
  update public.orders set customer_pickup_verified_at=now(),customer_pickup_code=null,status='delivered',
    payment_status=case when payment_method in ('card_on_delivery','cash_on_delivery') then 'paid' else payment_status end,
    delivered_at=now(),updated_at=now() where id=p_order_id;
  if v_order.payment_method in ('card_on_delivery','cash_on_delivery') then
    update public.ce_offline_payments set status='received',received_at=now(),updated_at=now()
      where order_id=p_order_id and status='pending';
    if not found then raise exception 'Registro de pagamento presencial ausente'; end if;
  end if;
  select owner_id into v_owner from public.companies where id=v_order.company_id;
  insert into public.notifications(user_id,title,message,type,data)
    values(v_order.client_id,'Retirada confirmada','Sua retirada foi confirmada com segurança pelo código.',
      'order_delivered',jsonb_build_object('orderId',p_order_id,'fulfillmentType','pickup'));
  if v_owner is not null then insert into public.notifications(user_id,title,message,type,data)
    values(v_owner,'Pedido retirado','O cliente retirou o pedido no estabelecimento.',
      'order_delivered',jsonb_build_object('orderId',p_order_id,'fulfillmentType','pickup')); end if;
  return true;
end;
$$;
revoke all on function public.confirm_customer_pickup(uuid,text) from public,anon;
grant execute on function public.confirm_customer_pickup(uuid,text) to authenticated;

comment on column public.orders.customer_pickup_code is 'Código secreto de uso único exibido apenas ao cliente para confirmar retirada no local.';
