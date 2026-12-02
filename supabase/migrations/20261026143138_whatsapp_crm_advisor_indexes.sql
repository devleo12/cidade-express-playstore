-- Cover the WhatsApp CRM foreign keys used by joins and deletion checks.
create index if not exists whatsapp_instances_created_by_idx
  on public.whatsapp_instances(created_by) where created_by is not null;
create index if not exists whatsapp_contacts_created_by_idx
  on public.whatsapp_contacts(created_by) where created_by is not null;
create index if not exists whatsapp_conversations_contact_idx
  on public.whatsapp_conversations(contact_id) where contact_id is not null;
create index if not exists whatsapp_messages_sent_by_idx
  on public.whatsapp_messages(sent_by) where sent_by is not null;

alter table private.whatsapp_send_slots
  add column if not exists id bigint generated always as identity;

do $$begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='private.whatsapp_send_slots'::regclass and contype='p'
  ) then
    alter table private.whatsapp_send_slots add primary key(id);
  end if;
end$$;
