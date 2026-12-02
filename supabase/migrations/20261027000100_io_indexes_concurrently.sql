-- pg-delta: transaction=false
-- Execute por Supabase CLI ou psql em conexão direta/Supavisor Session 5432.
-- Não execute no SQL Editor: ele envolve o comando em uma transação.

create index concurrently if not exists whatsapp_conversations_follow_up_due_idx
  on public.whatsapp_conversations(follow_up_at)
  where follow_up_at is not null
    and follow_up_notified_at is null
    and deleted_at is null;

create index concurrently if not exists whatsapp_conversations_unanswered_due_idx
  on public.whatsapp_conversations(last_customer_message_at)
  where last_customer_message_at is not null
    and deleted_at is null;

create index concurrently if not exists whatsapp_conversations_remarketing_due_idx
  on public.whatsapp_conversations(last_message_at)
  where last_message_at is not null
    and deleted_at is null
    and crm_stage in ('won', 'closed');

create index concurrently if not exists whatsapp_contacts_remarketing_idx
  on public.whatsapp_contacts(last_remarketing_at)
  where marketing_opt_in and marketing_opt_out_at is null and blocked_at is null;

create index concurrently if not exists notifications_user_unread_idx
  on public.notifications(user_id, created_at desc)
  where read = false;

