-- Cidade Express: conversa cliente-loja sem pedido, com RLS e notificação no servidor.
create table if not exists public.ce_direct_threads (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 client_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(company_id,client_id)
);
create table if not exists public.ce_direct_messages (
 id uuid primary key default gen_random_uuid(),
 thread_id uuid not null references public.ce_direct_threads(id) on delete cascade,
 sender_id uuid not null references auth.users(id) on delete cascade,
 body text not null check(char_length(btrim(body)) between 1 and 2000),
 created_at timestamptz not null default now()
);
create index if not exists ce_direct_threads_client on public.ce_direct_threads(client_id,updated_at desc);
create index if not exists ce_direct_threads_company on public.ce_direct_threads(company_id,updated_at desc);
create index if not exists ce_direct_messages_thread on public.ce_direct_messages(thread_id,created_at desc);
alter table public.ce_direct_threads enable row level security;
alter table public.ce_direct_messages enable row level security;
revoke all on public.ce_direct_threads,public.ce_direct_messages from anon;
grant select on public.ce_direct_threads to authenticated;
grant select,insert on public.ce_direct_messages to authenticated;
-- Id do dono é confirmado na tabela companies; client_id é auth.uid().
create policy ce_direct_thread_read on public.ce_direct_threads for select to authenticated using (
 client_id=(select auth.uid()) or exists (select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid()))
);
create policy ce_direct_message_read on public.ce_direct_messages for select to authenticated using (
 exists(select 1 from public.ce_direct_threads t where t.id=thread_id and (t.client_id=(select auth.uid()) or exists(select 1 from public.companies c where c.id=t.company_id and c.owner_id=(select auth.uid()))))
);
create policy ce_direct_message_send on public.ce_direct_messages for insert to authenticated with check (
 sender_id=(select auth.uid()) and exists(select 1 from public.ce_direct_threads t where t.id=thread_id and (t.client_id=(select auth.uid()) or exists(select 1 from public.companies c where c.id=t.company_id and c.owner_id=(select auth.uid()))))
);
create or replace function public.ce_get_or_create_direct_thread(p_company_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid(); result uuid;
begin
 if uid is null then raise exception 'Login necessário';end if;
 if not exists(select 1 from public.companies c where c.id=p_company_id and c.owner_id is not null) then raise exception 'Loja não disponível';end if;
 if exists(select 1 from public.companies c where c.id=p_company_id and c.owner_id=uid) then raise exception 'Não é possível iniciar conversa consigo mesmo';end if;
 insert into public.ce_direct_threads(company_id,client_id) values(p_company_id,uid)
 on conflict(company_id,client_id) do update set updated_at=public.ce_direct_threads.updated_at
 returning id into result;
 return result;
end $$;
revoke all on function public.ce_get_or_create_direct_thread(uuid) from public,anon;
grant execute on function public.ce_get_or_create_direct_thread(uuid) to authenticated;
create or replace function public.ce_direct_message_notify() returns trigger language plpgsql security definer set search_path='' as $$
declare recipient uuid; sender_name text;
begin
 select case when t.client_id=new.sender_id then c.owner_id else t.client_id end into recipient
 from public.ce_direct_threads t join public.companies c on c.id=t.company_id where t.id=new.thread_id;
 if recipient is null or recipient=new.sender_id then return new;end if;
 insert into public.notifications(user_id,title,message,type,data)
 values(recipient,'Nova mensagem da loja/cliente',left(new.body,160),'chat_message',jsonb_build_object('threadId',new.thread_id,'kind','direct'));
 update public.ce_direct_threads set updated_at=now() where id=new.thread_id;
 return new;
end $$;
drop trigger if exists ce_direct_message_notify_trg on public.ce_direct_messages;
create trigger ce_direct_message_notify_trg after insert on public.ce_direct_messages for each row execute function public.ce_direct_message_notify();
-- O push Android depende do dispatcher FCM configurado; este trigger cria o aviso persistente.
-- Chat de pedidos: avisar pelo backend para evitar falhas de RLS no navegador.
create or replace function public.ce_order_message_notify() returns trigger language plpgsql security definer set search_path='' as $$
declare r record;
begin
 for r in
  select distinct id from (
   select o.client_id as id from public.orders o where o.id=new.order_id
   union all
   select c.owner_id from public.orders o join public.companies c on c.id=o.company_id where o.id=new.order_id
   union all
   select co.user_id from public.orders o join public.couriers co on co.id=o.courier_id where o.id=new.order_id
  ) x where id is not null and id<>new.sender_id
 loop
  insert into public.notifications(user_id,title,message,type,data) values
   (r.id,'Nova mensagem no pedido',left(new.message,160),'chat_message',jsonb_build_object('orderId',new.order_id,'kind','order'));
 end loop;
 return new;
end $$;
drop trigger if exists ce_order_message_notify_trg on public.order_messages;
create trigger ce_order_message_notify_trg after insert on public.order_messages for each row execute function public.ce_order_message_notify();
