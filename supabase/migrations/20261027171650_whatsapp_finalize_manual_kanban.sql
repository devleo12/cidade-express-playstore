-- Separate an active WhatsApp attendance from its optional CRM Kanban card.
-- Finishing never deletes the conversation or its messages. A later inbound
-- message reopens the same row, while keeping Kanban inclusion manual.

alter table public.whatsapp_conversations
  add column if not exists kanban_visible boolean not null default false,
  add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid references auth.users(id) on delete set null;

-- Preserve cards that were already visible before Kanban became opt-in.
update public.whatsapp_conversations
set kanban_visible = true
where deleted_at is null
  and crm_status <> 'closed';

create index if not exists whatsapp_conversations_manual_kanban_idx
  on public.whatsapp_conversations(crm_stage, priority desc, last_message_at desc nulls last)
  where kanban_visible = true
    and deleted_at is null
    and crm_status <> 'closed';
