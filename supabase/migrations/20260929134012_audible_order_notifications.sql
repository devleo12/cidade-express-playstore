-- Gera notificacoes internas a partir da fonte de verdade do pedido.
-- Assim mudancas feitas pelo frontend, RPCs ou webhooks produzem o mesmo evento.
create or replace function public.notify_order_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company_user uuid;
  v_courier_user uuid;
  v_title text;
  v_message text;
  v_type text;
begin
  if tg_op <> 'UPDATE' or old.status is not distinct from new.status then
    return new;
  end if;

  select c.owner_id into v_company_user
  from public.companies c where c.id = new.company_id;

  if new.courier_id is not null then
    select c.user_id into v_courier_user
    from public.couriers c where c.id = new.courier_id;
  end if;

  if new.status = 'paid' then
    v_title := 'Novo pedido pago';
    v_message := 'Pedido #' || left(new.id::text, 8) || ' recebido. Taxa de entrega: R$ ' ||
      replace(to_char(coalesce(new.delivery_fee, 0), 'FM999999990D00'), '.', ',');
    v_type := 'order_received';

    insert into public.notifications(user_id, title, message, type, data, read)
    select v_company_user, v_title, v_message, v_type,
      jsonb_build_object('orderId', new.id, 'deliveryFee', new.delivery_fee), false
    where v_company_user is not null and not exists (
      select 1 from public.notifications n where n.user_id = v_company_user
        and n.type = v_type and n.data->>'orderId' = new.id::text
        and n.created_at > now() - interval '15 seconds'
    );
    return new;
  end if;

  select
    case new.status
      when 'accepted_by_store' then 'Pedido aceito pela loja'
      when 'preparing' then 'Pedido em preparo'
      when 'ready' then 'Pedido pronto'
      when 'waiting_courier' then 'Procurando entregador'
      when 'on_delivery' then 'Pedido saiu para entrega'
      when 'picked_up' then 'Pedido coletado'
      when 'delivered' then 'Pedido entregue'
      when 'cancelled' then 'Pedido cancelado'
      else 'Pedido atualizado'
    end,
    case new.status
      when 'accepted_by_store' then 'A loja aceitou o pedido #' || left(new.id::text, 8) || '.'
      when 'preparing' then 'Seu pedido #' || left(new.id::text, 8) || ' está sendo preparado.'
      when 'ready' then 'Seu pedido #' || left(new.id::text, 8) || ' está pronto.'
      when 'waiting_courier' then 'Estamos procurando um entregador para o pedido #' || left(new.id::text, 8) || '.'
      when 'on_delivery' then 'O entregador iniciou a entrega do pedido #' || left(new.id::text, 8) || '.'
      when 'picked_up' then 'O pedido #' || left(new.id::text, 8) || ' foi coletado.'
      when 'delivered' then 'O pedido #' || left(new.id::text, 8) || ' foi entregue.'
      when 'cancelled' then 'O pedido #' || left(new.id::text, 8) || ' foi cancelado.'
      else 'O pedido #' || left(new.id::text, 8) || ' foi atualizado.'
    end,
    case new.status
      when 'accepted_by_store' then 'order_accepted'
      when 'preparing' then 'order_preparing'
      when 'ready' then 'order_ready'
      when 'waiting_courier' then 'order_ready'
      when 'on_delivery' then 'order_on_delivery'
      when 'picked_up' then 'order_on_delivery'
      when 'delivered' then 'order_delivered'
      when 'cancelled' then 'order_cancelled'
      else 'order_updated'
    end
  into v_title, v_message, v_type;

  insert into public.notifications(user_id, title, message, type, data, read)
  select new.client_id, v_title, v_message, v_type,
    jsonb_build_object('orderId', new.id, 'status', new.status, 'deliveryFee', new.delivery_fee), false
  where new.client_id is not null and not exists (
    select 1 from public.notifications n where n.user_id = new.client_id
      and n.type = v_type and n.data->>'orderId' = new.id::text
      and n.created_at > now() - interval '15 seconds'
  );

  if new.status in ('on_delivery', 'picked_up', 'delivered', 'cancelled') then
    insert into public.notifications(user_id, title, message, type, data, read)
    select v_company_user, v_title, v_message, v_type,
      jsonb_build_object('orderId', new.id, 'status', new.status, 'deliveryFee', new.delivery_fee), false
    where v_company_user is not null and not exists (
      select 1 from public.notifications n where n.user_id = v_company_user
        and n.type = v_type and n.data->>'orderId' = new.id::text
        and n.created_at > now() - interval '15 seconds'
    );
  end if;

  if new.status in ('delivered', 'cancelled') then
    insert into public.notifications(user_id, title, message, type, data, read)
    select v_courier_user, v_title, v_message, v_type,
      jsonb_build_object('orderId', new.id, 'status', new.status, 'deliveryFee', new.delivery_fee), false
    where v_courier_user is not null and not exists (
      select 1 from public.notifications n where n.user_id = v_courier_user
        and n.type = v_type and n.data->>'orderId' = new.id::text
        and n.created_at > now() - interval '15 seconds'
    );
  end if;

  return new;
end;
$$;

revoke all on function public.notify_order_status_change() from public, anon, authenticated;

drop trigger if exists orders_audible_notifications_trg on public.orders;
create trigger orders_audible_notifications_trg
after update of status on public.orders
for each row execute function public.notify_order_status_change();

