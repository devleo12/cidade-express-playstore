-- Private attachments shared only with participants of the related conversation.
alter table public.ce_direct_messages
  add column if not exists attachment_path text,
  add column if not exists attachment_name text,
  add column if not exists attachment_type text,
  add column if not exists attachment_size bigint;

alter table public.order_messages
  add column if not exists attachment_path text,
  add column if not exists attachment_name text,
  add column if not exists attachment_type text,
  add column if not exists attachment_size bigint;

alter table public.support_ticket_messages
  add column if not exists attachment_path text,
  add column if not exists attachment_name text,
  add column if not exists attachment_type text,
  add column if not exists attachment_size bigint;

do $$
declare table_name text;
begin
  foreach table_name in array array['ce_direct_messages', 'order_messages', 'support_ticket_messages'] loop
    execute format('alter table public.%I drop constraint if exists %I', table_name, table_name || '_attachment_complete');
    execute format(
      'alter table public.%I add constraint %I check ((attachment_path is null and attachment_name is null and attachment_type is null and attachment_size is null) or (attachment_path is not null and attachment_name is not null and attachment_type is not null and attachment_size between 1 and 10485760))',
      table_name, table_name || '_attachment_complete'
    );
  end loop;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'conversation-attachments', 'conversation-attachments', false, 10485760,
  array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf',
    'text/plain', 'text/csv', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]::text[]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.can_read_conversation_attachment(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (storage.foldername(object_name))[1] = (select auth.uid())::text
    or exists (
      select 1 from public.ce_direct_messages m
      join public.ce_direct_threads t on t.id = m.thread_id
      left join public.companies c on c.id = t.company_id
      where m.attachment_path = object_name
        and (t.client_id = (select auth.uid()) or c.owner_id = (select auth.uid()))
    )
    or exists (
      select 1 from public.order_messages m
      where m.attachment_path = object_name and public.can_see_order(m.order_id)
    )
    or exists (
      select 1 from public.support_ticket_messages m
      join public.support_tickets t on t.id = m.ticket_id
      left join public.orders o on o.id = t.order_id
      left join public.companies c on c.id = o.company_id
      where m.attachment_path = object_name
        and (
          t.user_id = (select auth.uid())
          or (t.recipient_type = 'company' and c.owner_id = (select auth.uid()))
          or public.is_admin()
          or public.staff_has_permission('support.manage')
        )
    );
$$;

revoke all on function private.can_read_conversation_attachment(text) from public;
grant execute on function private.can_read_conversation_attachment(text) to authenticated;

drop policy if exists conversation_attachments_insert on storage.objects;
create policy conversation_attachments_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'conversation-attachments'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists conversation_attachments_read on storage.objects;
create policy conversation_attachments_read on storage.objects
for select to authenticated
using (
  bucket_id = 'conversation-attachments'
  and private.can_read_conversation_attachment(name)
);

drop policy if exists conversation_attachments_delete on storage.objects;
create policy conversation_attachments_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'conversation-attachments'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create or replace function public.ce_mirror_order_message_into_direct()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_client uuid;
  v_owner uuid;
  v_thread uuid;
begin
  if new.sender_role not in ('client', 'company') or new.message_type <> 'text' then return new; end if;
  select o.company_id, o.client_id, c.owner_id into v_company, v_client, v_owner
  from public.orders o join public.companies c on c.id = o.company_id where o.id = new.order_id;
  if v_company is null or v_owner is null or v_client is null or new.sender_id not in (v_client, v_owner) then return new; end if;
  insert into public.ce_direct_threads(company_id, client_id) values(v_company, v_client)
  on conflict(company_id, client_id) do update set updated_at = now()
  returning id into v_thread;
  insert into public.ce_direct_messages(
    thread_id, sender_id, body, created_at, order_id, source_order_message_id,
    attachment_path, attachment_name, attachment_type, attachment_size
  ) values (
    v_thread, new.sender_id, new.message, new.created_at, new.order_id, new.id,
    new.attachment_path, new.attachment_name, new.attachment_type, new.attachment_size
  ) on conflict(source_order_message_id) do nothing;
  return new;
end $$;
