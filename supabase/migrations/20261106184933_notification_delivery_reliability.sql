-- Entrega confiável de notificações e abertura da conversa correta.
-- A função permite transferir com segurança o token físico quando outro usuário
-- entra no mesmo aparelho; auth.uid() continua sendo a fonte de identidade.
create or replace function public.ce_register_fcm_token(
  p_token text,
  p_platform text default 'android'
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_token text := btrim(coalesce(p_token, ''));
  v_platform text := lower(btrim(coalesce(p_platform, 'android')));
begin
  if v_user is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if char_length(v_token) < 32 or char_length(v_token) > 4096 then
    raise exception 'INVALID_FCM_TOKEN' using errcode = '22023';
  end if;
  if v_platform <> 'android' then
    raise exception 'INVALID_PLATFORM' using errcode = '22023';
  end if;

  insert into public.fcm_device_tokens(user_id, token, platform, enabled, updated_at)
  values(v_user, v_token, v_platform, true, now())
  on conflict(token) do update set
    user_id = excluded.user_id,
    platform = excluded.platform,
    enabled = true,
    updated_at = now();
end;
$$;

revoke all on function public.ce_register_fcm_token(text,text) from public, anon;
grant execute on function public.ce_register_fcm_token(text,text) to authenticated;

-- Postgres Changes somente entrega eventos de tabelas incluídas na publicação.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'ce_direct_messages'
  ) then
    alter publication supabase_realtime add table public.ce_direct_messages;
  end if;
end $$;

-- Inclui threadId nas mensagens de pedido para cliente/loja. O entregador
-- continua isolado da conversa privada e abre a área operacional do pedido.
create or replace function public.ce_order_message_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid;
  v_owner uuid;
  v_courier_user uuid;
  v_thread uuid;
  v_title text;
begin
  select o.client_id, c.owner_id, co.user_id
    into v_client, v_owner, v_courier_user
  from public.orders o
  join public.companies c on c.id = o.company_id
  left join public.couriers co on co.id = o.courier_id
  where o.id = new.order_id;

  select t.id into v_thread
  from public.ce_direct_threads t
  join public.orders o on o.company_id = t.company_id and o.client_id = t.client_id
  where o.id = new.order_id
  limit 1;

  v_title := case new.sender_role
    when 'client' then 'Nova mensagem do cliente'
    when 'company' then 'Nova mensagem da loja'
    when 'courier' then 'Nova mensagem do entregador'
    else 'Nova mensagem no pedido'
  end;

  if v_client is not null and v_client <> new.sender_id then
    insert into public.notifications(user_id,title,message,type,data)
    values(v_client,v_title,left(new.message,160),'chat_message',
      jsonb_strip_nulls(jsonb_build_object('orderId',new.order_id,'threadId',v_thread,'kind','order')));
  end if;
  if v_owner is not null and v_owner <> new.sender_id then
    insert into public.notifications(user_id,title,message,type,data)
    values(v_owner,v_title,left(new.message,160),'chat_message',
      jsonb_strip_nulls(jsonb_build_object('orderId',new.order_id,'threadId',v_thread,'kind','order')));
  end if;
  if v_courier_user is not null and v_courier_user <> new.sender_id then
    insert into public.notifications(user_id,title,message,type,data)
    values(v_courier_user,v_title,left(new.message,160),'chat_message',
      jsonb_build_object('orderId',new.order_id,'kind','order'));
  end if;
  return new;
end;
$$;

revoke all on function public.ce_order_message_notify() from public, anon, authenticated;
