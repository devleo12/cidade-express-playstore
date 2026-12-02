-- CRM automations, employee signature and mobile-friendly Kanban workflow.

alter table public.whatsapp_instances
  add column if not exists show_sender_name boolean not null default true,
  add column if not exists outside_hours_enabled boolean not null default false,
  add column if not exists outside_hours_message text not null default
    'Olá! Recebemos sua mensagem fora do nosso horário de atendimento. Retornaremos assim que a equipe estiver disponível.',
  add column if not exists business_timezone text not null default 'America/Sao_Paulo',
  add column if not exists business_hours jsonb not null default jsonb_build_object(
    '0', jsonb_build_object('enabled', false, 'start', '08:00', 'end', '18:00'),
    '1', jsonb_build_object('enabled', true,  'start', '08:00', 'end', '18:00'),
    '2', jsonb_build_object('enabled', true,  'start', '08:00', 'end', '18:00'),
    '3', jsonb_build_object('enabled', true,  'start', '08:00', 'end', '18:00'),
    '4', jsonb_build_object('enabled', true,  'start', '08:00', 'end', '18:00'),
    '5', jsonb_build_object('enabled', true,  'start', '08:00', 'end', '18:00'),
    '6', jsonb_build_object('enabled', true,  'start', '08:00', 'end', '12:00')
  );

alter table public.whatsapp_instances
  drop constraint if exists whatsapp_instances_outside_hours_message_check;
alter table public.whatsapp_instances
  add constraint whatsapp_instances_outside_hours_message_check
  check (length(outside_hours_message) between 1 and 2000);

alter table public.whatsapp_instances
  drop constraint if exists whatsapp_instances_timezone_check;
alter table public.whatsapp_instances
  add constraint whatsapp_instances_timezone_check
  check (business_timezone ~ '^[A-Za-z_]+(/[A-Za-z_+-]+)+$' and length(business_timezone) <= 80);

alter table public.whatsapp_instances
  drop constraint if exists whatsapp_instances_business_hours_check;
alter table public.whatsapp_instances
  add constraint whatsapp_instances_business_hours_check
  check (jsonb_typeof(business_hours) = 'object');

alter table public.whatsapp_conversations
  add column if not exists crm_stage text not null default 'new',
  add column if not exists priority smallint not null default 0,
  add column if not exists follow_up_at timestamptz,
  add column if not exists last_auto_reply_at timestamptz;

update public.whatsapp_conversations
set crm_stage = case crm_status
  when 'pending' then 'follow_up'
  when 'closed' then 'closed'
  else 'new'
end
where crm_stage = 'new';

alter table public.whatsapp_conversations
  drop constraint if exists whatsapp_conversations_crm_stage_check;
alter table public.whatsapp_conversations
  add constraint whatsapp_conversations_crm_stage_check
  check (crm_stage in ('new','in_progress','waiting_customer','follow_up','won','closed'));

alter table public.whatsapp_conversations
  drop constraint if exists whatsapp_conversations_priority_check;
alter table public.whatsapp_conversations
  add constraint whatsapp_conversations_priority_check check (priority between 0 and 3);

create index if not exists whatsapp_conversations_stage_idx
  on public.whatsapp_conversations(crm_stage, priority desc, last_message_at desc nulls last);
create index if not exists whatsapp_conversations_follow_up_idx
  on public.whatsapp_conversations(follow_up_at)
  where follow_up_at is not null and crm_stage not in ('won','closed');

-- Atomically limits the outside-hours response to one per conversation every
-- eight hours, even if Evolution retries the same webhook concurrently.
create or replace function public.ce_whatsapp_claim_auto_reply(p_conversation uuid)
returns boolean
language plpgsql security definer set search_path='' as $$
declare claimed uuid;begin
 update public.whatsapp_conversations
 set last_auto_reply_at=now()
 where id=p_conversation
   and (last_auto_reply_at is null or last_auto_reply_at < now()-interval '8 hours')
 returning id into claimed;
 return claimed is not null;
end $$;

revoke all on function public.ce_whatsapp_claim_auto_reply(uuid) from public, anon, authenticated;
grant execute on function public.ce_whatsapp_claim_auto_reply(uuid) to service_role;
