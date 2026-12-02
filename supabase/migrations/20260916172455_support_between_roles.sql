-- Chamados pertencem ao solicitante; a loja participa apenas se o pedido for dela.
begin;
-- O esquema de producao anterior nao incluia a descricao nem a prioridade.
alter table public.support_tickets
  add column if not exists message text not null default '',
  add column if not exists priority text not null default 'medium',
  add column if not exists recipient_type text not null default 'admin';

alter table public.support_tickets
  drop constraint if exists support_tickets_priority_check;
alter table public.support_tickets
  add constraint support_tickets_priority_check check (priority in ('low', 'medium', 'high'));
alter table public.support_tickets
  drop constraint if exists support_tickets_recipient_type_check;
alter table public.support_tickets
  add constraint support_tickets_recipient_type_check
  check (recipient_type in ('admin', 'company') and (recipient_type <> 'company' or order_id is not null));

alter table public.support_tickets enable row level security;
alter table public.support_ticket_messages enable row level security;

drop policy if exists tickets_select on public.support_tickets;
drop policy if exists tickets_insert on public.support_tickets;
drop policy if exists tickets_update on public.support_tickets;
drop policy if exists ticket_msgs_select on public.support_ticket_messages;
drop policy if exists ticket_msgs_insert on public.support_ticket_messages;

create policy tickets_select on public.support_tickets for select to authenticated
using (
  user_id = (select auth.uid()) or public.is_admin()
  or (recipient_type = 'company' and exists (
    select 1 from public.orders o
    join public.companies c on c.id = o.company_id
    where o.id = support_tickets.order_id and c.owner_id = (select auth.uid())
  ))
);

create policy tickets_insert on public.support_tickets for insert to authenticated
with check (
  user_id = (select auth.uid())
  and (recipient_type = 'admin' or (
    recipient_type = 'company' and exists (
      select 1 from public.orders o
      where o.id = support_tickets.order_id and o.client_id = (select auth.uid())
    )
  ))
  and (order_id is null or exists (
    select 1 from public.orders o
    where o.id = support_tickets.order_id
      and (o.client_id = (select auth.uid()) or exists (
        select 1 from public.companies c
        where c.id = o.company_id and c.owner_id = (select auth.uid())
      ))
  ))
);

-- Somente administrador muda o estado. A loja e o cliente respondem na conversa.
create policy tickets_update on public.support_tickets for update to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy ticket_msgs_select on public.support_ticket_messages for select to authenticated
using (exists (select 1 from public.support_tickets t where t.id = ticket_id));

create policy ticket_msgs_insert on public.support_ticket_messages for insert to authenticated
with check (
  sender_id = (select auth.uid()) and length(trim(text)) > 0
  and exists (
    select 1 from public.support_tickets t
    where t.id = ticket_id and t.status in ('open', 'in_progress')
  )
);

-- A Data API requer permissao SQL alem das politicas RLS.
grant select, insert on public.support_tickets to authenticated;
revoke update on public.support_tickets from authenticated;
grant update (status, updated_at) on public.support_tickets to authenticated;
grant select, insert on public.support_ticket_messages to authenticated;

create index if not exists idx_support_tickets_order on public.support_tickets(order_id)
where order_id is not null;
create index if not exists idx_support_tickets_recipient_status
on public.support_tickets(recipient_type, status, created_at desc);

commit;

