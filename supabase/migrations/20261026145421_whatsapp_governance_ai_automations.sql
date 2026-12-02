-- WhatsApp governance, LID reconciliation, auditable requests and scheduled automations.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

alter table public.whatsapp_instances
  add column if not exists lunch_enabled boolean not null default false,
  add column if not exists lunch_message text not null default 'Olá! Nossa equipe está em horário de almoço. Retornaremos assim que o atendimento for retomado.',
  add column if not exists unanswered_enabled boolean not null default false,
  add column if not exists unanswered_minutes integer not null default 30,
  add column if not exists unanswered_action text not null default 'notify',
  add column if not exists unanswered_message text not null default 'Olá! Seu atendimento continua aberto e nossa equipe retornará em breve.',
  add column if not exists document_trigger_enabled boolean not null default false,
  add column if not exists ai_enabled boolean not null default false,
  add column if not exists ai_model text not null default 'grok-4.7',
  add column if not exists ai_follow_up_enabled boolean not null default false,
  add column if not exists ai_remarketing_enabled boolean not null default false,
  add column if not exists remarketing_after_days integer not null default 30,
  add column if not exists ai_scheduling_enabled boolean not null default false,
  add column if not exists ai_system_prompt text not null default 'Responda em português do Brasil, de forma profissional, curta e honesta. Nunca invente preços, prazos ou políticas.';

alter table public.whatsapp_instances drop constraint if exists whatsapp_instances_governance_check;
alter table public.whatsapp_instances add constraint whatsapp_instances_governance_check check (
  length(lunch_message) between 1 and 2000 and unanswered_minutes between 5 and 1440 and
  unanswered_action in ('notify','close','ai_follow_up') and length(unanswered_message) between 1 and 2000 and
  remarketing_after_days between 1 and 365 and length(ai_model) between 1 and 100 and length(ai_system_prompt) between 1 and 5000
);

alter table public.whatsapp_conversations
  add column if not exists last_customer_message_at timestamptz,
  add column if not exists last_staff_reply_at timestamptz,
  add column if not exists unanswered_handled_at timestamptz,
  add column if not exists follow_up_notified_at timestamptz,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references auth.users(id) on delete set null;

alter table public.whatsapp_contacts
  add column if not exists blocked_at timestamptz,
  add column if not exists blocked_by uuid references auth.users(id) on delete set null,
  add column if not exists marketing_opt_in boolean not null default false,
  add column if not exists marketing_opt_out_at timestamptz,
  add column if not exists last_remarketing_at timestamptz;

create table if not exists public.whatsapp_jid_aliases (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references public.whatsapp_instances(id) on delete cascade,
  alias_jid text not null,
  canonical_jid text not null,
  phone_number text not null,
  created_at timestamptz not null default now(),
  unique(instance_id, alias_jid)
);

create table if not exists public.whatsapp_admin_requests (
  id uuid primary key default gen_random_uuid(),
  request_type text not null check (request_type in ('block_contact','unblock_contact','delete_conversation')),
  conversation_id uuid references public.whatsapp_conversations(id) on delete set null,
  contact_id uuid references public.whatsapp_contacts(id) on delete set null,
  requested_by uuid not null references auth.users(id) on delete restrict,
  reason text not null check (length(reason) between 5 and 2000),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now()
);

create table if not exists public.whatsapp_audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text,
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now()
);

create table if not exists public.whatsapp_documents (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 160),
  description text not null default '',
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null default 'application/pdf',
  trigger_keywords text[] not null default '{}',
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whatsapp_automation_jobs (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references public.whatsapp_instances(id) on delete cascade,
  conversation_id uuid references public.whatsapp_conversations(id) on delete cascade,
  job_type text not null check (job_type in ('unanswered_notify','unanswered_close','ai_follow_up','ai_remarketing','ai_scheduling')),
  scheduled_for timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','processing','completed','failed','cancelled')),
  attempts integer not null default 0,
  last_error text,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists whatsapp_automation_jobs_active_idx
  on public.whatsapp_automation_jobs(conversation_id,job_type)
  where status in ('pending','processing');
create index if not exists whatsapp_admin_requests_pending_idx on public.whatsapp_admin_requests(created_at) where status='pending';
create index if not exists whatsapp_audit_logs_actor_idx on public.whatsapp_audit_logs(actor_id,created_at desc);
create index if not exists whatsapp_automation_jobs_due_idx on public.whatsapp_automation_jobs(scheduled_for) where status='pending';

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('whatsapp-documents','whatsapp-documents',false,15728640,array['application/pdf'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

alter table public.whatsapp_jid_aliases enable row level security;
alter table public.whatsapp_admin_requests enable row level security;
alter table public.whatsapp_audit_logs enable row level security;
alter table public.whatsapp_documents enable row level security;
alter table public.whatsapp_automation_jobs enable row level security;

drop policy if exists ce_whatsapp_requests_read on public.whatsapp_admin_requests;
create policy ce_whatsapp_requests_read on public.whatsapp_admin_requests for select to authenticated
using ((select public.ce_is_principal()) or requested_by=(select auth.uid()));
drop policy if exists ce_whatsapp_audit_read on public.whatsapp_audit_logs;
create policy ce_whatsapp_audit_read on public.whatsapp_audit_logs for select to authenticated
using ((select public.ce_is_principal()));
drop policy if exists ce_whatsapp_documents_read on public.whatsapp_documents;
create policy ce_whatsapp_documents_read on public.whatsapp_documents for select to authenticated
using (public.staff_has_permission('whatsapp.manage'));

grant select on public.whatsapp_admin_requests,public.whatsapp_audit_logs,public.whatsapp_documents to authenticated;
revoke all on public.whatsapp_admin_requests,public.whatsapp_audit_logs,public.whatsapp_documents from anon;
revoke all on public.whatsapp_jid_aliases,public.whatsapp_automation_jobs from anon,authenticated;
revoke insert,update,delete on public.whatsapp_admin_requests,public.whatsapp_audit_logs,public.whatsapp_documents from anon,authenticated;

create schema if not exists private;
create table if not exists private.whatsapp_automation_secret (
  singleton boolean primary key default true check(singleton),
  secret text not null default encode(gen_random_bytes(32),'hex'),
  created_at timestamptz not null default now()
);
insert into private.whatsapp_automation_secret(singleton) values(true) on conflict(singleton) do nothing;
revoke all on private.whatsapp_automation_secret from public,anon,authenticated;

create or replace function public.ce_whatsapp_validate_automation_secret(p_secret text)
returns boolean language sql security definer set search_path='' as $$
  select exists(select 1 from private.whatsapp_automation_secret where secret=p_secret)
$$;
revoke all on function public.ce_whatsapp_validate_automation_secret(text) from public,anon,authenticated;
grant execute on function public.ce_whatsapp_validate_automation_secret(text) to service_role;

create or replace function public.ce_whatsapp_automation_tick()
returns void language plpgsql security definer set search_path='' as $$
begin
  insert into public.notifications(user_id,title,message,type,data)
  select coalesce(c.assigned_to,u.id),'Retorno de WhatsApp agendado',coalesce(c.display_name,c.remote_jid),'whatsapp_follow_up',jsonb_build_object('conversation_id',c.id)
  from public.whatsapp_conversations c
  left join lateral (select id from public.users where user_type='admin' order by created_at limit 1) u on true
  where c.follow_up_at<=now() and c.follow_up_notified_at is null and c.deleted_at is null and c.crm_stage not in ('won','closed');
  update public.whatsapp_conversations set follow_up_notified_at=now()
  where follow_up_at<=now() and follow_up_notified_at is null and deleted_at is null and crm_stage not in ('won','closed');

  insert into public.whatsapp_automation_jobs(instance_id,conversation_id,job_type,scheduled_for)
  select c.instance_id,c.id,case i.unanswered_action when 'close' then 'unanswered_close' when 'ai_follow_up' then 'ai_follow_up' else 'unanswered_notify' end,now()
  from public.whatsapp_conversations c join public.whatsapp_instances i on i.id=c.instance_id
  where i.unanswered_enabled and c.deleted_at is null and c.crm_stage not in ('won','closed')
    and c.last_customer_message_at is not null
    and (c.last_staff_reply_at is null or c.last_staff_reply_at<c.last_customer_message_at)
    and c.last_customer_message_at<=now()-make_interval(mins=>i.unanswered_minutes)
    and (c.unanswered_handled_at is null or c.unanswered_handled_at<c.last_customer_message_at)
  on conflict do nothing;

  -- Remarketing is only queued for contacts with recorded consent and never for blocked/opted-out contacts.
  insert into public.whatsapp_automation_jobs(instance_id,conversation_id,job_type,scheduled_for)
  select c.instance_id,c.id,'ai_remarketing',now()
  from public.whatsapp_conversations c
  join public.whatsapp_instances i on i.id=c.instance_id
  join public.whatsapp_contacts ct on ct.id=c.contact_id
  where i.ai_enabled and i.ai_remarketing_enabled and c.deleted_at is null
    and c.crm_stage in ('won','closed') and ct.marketing_opt_in and ct.marketing_opt_out_at is null and ct.blocked_at is null
    and c.last_message_at<=now()-make_interval(days=>i.remarketing_after_days)
    and (ct.last_remarketing_at is null or ct.last_remarketing_at<=now()-make_interval(days=>i.remarketing_after_days))
  on conflict do nothing;

  perform net.http_post(
    url:='https://emfaildhgfmjqvznktmy.supabase.co/functions/v1/whatsapp-automations',
    headers:=jsonb_build_object('Content-Type','application/json','x-automation-secret',(select secret from private.whatsapp_automation_secret where singleton)),
    body:='{}'::jsonb,
    timeout_milliseconds:=20000
  );
end $$;
revoke all on function public.ce_whatsapp_automation_tick() from public,anon,authenticated;

do $$begin
  perform cron.unschedule(jobid) from cron.job where jobname='cidade-express-whatsapp-automations';
exception when undefined_table then null; end$$;
select cron.schedule('cidade-express-whatsapp-automations','* * * * *','select public.ce_whatsapp_automation_tick()');

-- Remove only empty LID placeholders. Message-bearing conversations are retained for safe reconciliation.
delete from public.whatsapp_conversations c
where c.remote_jid like '%@lid' and c.last_message_at is null
  and not exists(select 1 from public.whatsapp_messages m where m.conversation_id=c.id);
delete from public.whatsapp_contacts c
where c.remote_jid like '%@lid'
  and not exists(select 1 from public.whatsapp_conversations x where x.contact_id=c.id);
