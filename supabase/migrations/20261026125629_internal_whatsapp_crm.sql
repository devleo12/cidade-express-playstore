-- Internal WhatsApp/CRM workspace backed by Evolution API.
-- No Evolution credential is persisted in Postgres: API URL/key and webhook
-- secret live exclusively in Edge Function secrets.

alter table public.staff_members drop constraint if exists staff_permission_allowlist;
alter table public.staff_members add constraint staff_permission_allowlist
  check (permissions is null or permissions <@ array[
    'customers.read','support.manage','plans.manage','registrations.create',
    'registrations.review','operations.view','whatsapp.manage'
  ]::text[]);

alter table public.access_invitations drop constraint if exists access_invitations_check;
alter table public.access_invitations drop constraint if exists access_invitations_scope_permissions_check;
alter table public.access_invitations add constraint access_invitations_scope_permissions_check check (
  (scope='store' and company_id is not null and prospect_id is null and
    permissions <@ array['inventory.manage','orders.manage','payments.read','settings.manage']::text[])
  or
  (scope='platform' and company_id is null and prospect_id is null and
    permissions <@ array['customers.read','support.manage','plans.manage','registrations.create',
      'registrations.review','operations.view','whatsapp.manage']::text[])
  or
  (scope='merchant' and company_id is null and prospect_id is not null and cardinality(permissions)=0)
);

create or replace function public.ce_access_context() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare stores jsonb; perms text[];begin
 if not private.ce_live_actor() then raise exception 'Sessão inválida' using errcode='42501';end if;
 select coalesce(jsonb_agg(x),'[]') into stores from (
  select c.id,c.name,true as owner,array['inventory.manage','orders.manage','payments.read','settings.manage']::text[] as permissions from public.companies c where c.owner_id=auth.uid()
  union all select c.id,c.name,false,m.permissions from public.company_team_members m join public.companies c on c.id=m.company_id where m.user_id=auth.uid() and m.is_active and c.owner_id<>auth.uid()) x;
 select coalesce(array_agg(p),'{}') into perms from unnest(array[
  'customers.read','support.manage','plans.manage','registrations.create',
  'registrations.review','operations.view','whatsapp.manage'
 ]::text[]) p where public.staff_has_permission(p);
 return jsonb_build_object('stores',stores,'platformPermissions',perms,'principal',public.ce_is_principal());end $$;

create table if not exists public.whatsapp_instances (
  id uuid primary key default gen_random_uuid(),
  instance_name text not null unique check (instance_name ~ '^[A-Za-z0-9_-]{2,80}$'),
  status text not null default 'disconnected' check (status in ('new','connecting','open','disconnected','close','unknown','error')),
  phone_number text,
  profile_name text,
  connected_at timestamptz,
  last_event_at timestamptz,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whatsapp_contacts (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references public.whatsapp_instances(id) on delete cascade,
  remote_jid text not null,
  phone_number text not null check (phone_number ~ '^[0-9]{8,20}$'),
  display_name text,
  push_name text,
  profile_picture_url text,
  notes text not null default '' check (length(notes) <= 10000),
  tags text[] not null default '{}',
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(instance_id, remote_jid)
);

create table if not exists public.whatsapp_conversations (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references public.whatsapp_instances(id) on delete cascade,
  contact_id uuid references public.whatsapp_contacts(id) on delete set null,
  remote_jid text not null,
  display_name text,
  crm_status text not null default 'open' check (crm_status in ('open','pending','closed')),
  assigned_to uuid references public.users(id) on delete set null,
  unread_count integer not null default 0 check (unread_count >= 0),
  last_message_preview text,
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(instance_id, remote_jid)
);

create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references public.whatsapp_instances(id) on delete cascade,
  conversation_id uuid not null references public.whatsapp_conversations(id) on delete cascade,
  evolution_message_id text not null,
  remote_jid text not null,
  direction text not null check (direction in ('inbound','outbound')),
  message_type text not null check (message_type in ('text','image','audio','video','document','sticker','contact','location','unknown')),
  body text,
  caption text,
  media_path text,
  mime_type text,
  file_name text,
  delivery_status text not null default 'sent' check (delivery_status in ('queued','sent','delivered','read','failed','deleted')),
  sent_by uuid references public.users(id) on delete set null,
  quoted_message_id text,
  metadata jsonb not null default '{}',
  message_timestamp timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(instance_id, evolution_message_id)
);

create index if not exists whatsapp_contacts_phone_idx on public.whatsapp_contacts(phone_number);
create index if not exists whatsapp_conversations_last_idx on public.whatsapp_conversations(last_message_at desc nulls last);
create index if not exists whatsapp_conversations_assignee_idx on public.whatsapp_conversations(assigned_to, crm_status);
create index if not exists whatsapp_messages_conversation_idx on public.whatsapp_messages(conversation_id, message_timestamp desc, id desc);

create table if not exists private.whatsapp_send_slots (
  actor_id uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_send_slots_actor_idx on private.whatsapp_send_slots(actor_id, created_at);
revoke all on private.whatsapp_send_slots from public, anon, authenticated;

create or replace function public.ce_whatsapp_claim_send_slot() returns boolean
language plpgsql security definer set search_path='' as $$
declare actor_count integer; global_count integer;begin
 if not public.staff_has_permission('whatsapp.manage') then
  raise exception 'Acesso negado' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('whatsapp-send:' || auth.uid()::text,0));
 delete from private.whatsapp_send_slots where created_at < now()-interval '5 minutes';
 select count(*) into actor_count from private.whatsapp_send_slots where actor_id=auth.uid() and created_at>now()-interval '1 minute';
 select count(*) into global_count from private.whatsapp_send_slots where created_at>now()-interval '1 minute';
 if actor_count>=30 or global_count>=180 then return false;end if;
 insert into private.whatsapp_send_slots(actor_id) values(auth.uid());
 return true;
end $$;

create or replace function private.ce_whatsapp_touch() returns trigger
language plpgsql set search_path='' as $$begin new.updated_at=now();return new;end$$;

drop trigger if exists ce_whatsapp_instances_touch on public.whatsapp_instances;
create trigger ce_whatsapp_instances_touch before update on public.whatsapp_instances
for each row execute function private.ce_whatsapp_touch();
drop trigger if exists ce_whatsapp_contacts_touch on public.whatsapp_contacts;
create trigger ce_whatsapp_contacts_touch before update on public.whatsapp_contacts
for each row execute function private.ce_whatsapp_touch();
drop trigger if exists ce_whatsapp_conversations_touch on public.whatsapp_conversations;
create trigger ce_whatsapp_conversations_touch before update on public.whatsapp_conversations
for each row execute function private.ce_whatsapp_touch();
drop trigger if exists ce_whatsapp_messages_touch on public.whatsapp_messages;
create trigger ce_whatsapp_messages_touch before update on public.whatsapp_messages
for each row execute function private.ce_whatsapp_touch();

alter table public.whatsapp_instances enable row level security;
alter table public.whatsapp_contacts enable row level security;
alter table public.whatsapp_conversations enable row level security;
alter table public.whatsapp_messages enable row level security;

revoke all on public.whatsapp_instances, public.whatsapp_contacts,
  public.whatsapp_conversations, public.whatsapp_messages from anon, authenticated;
grant select on public.whatsapp_instances, public.whatsapp_contacts,
  public.whatsapp_conversations, public.whatsapp_messages to authenticated;
grant all on public.whatsapp_instances, public.whatsapp_contacts,
  public.whatsapp_conversations, public.whatsapp_messages to service_role;

drop policy if exists ce_whatsapp_instances_read on public.whatsapp_instances;
create policy ce_whatsapp_instances_read on public.whatsapp_instances for select to authenticated
using (public.staff_has_permission('whatsapp.manage'));
drop policy if exists ce_whatsapp_contacts_read on public.whatsapp_contacts;
create policy ce_whatsapp_contacts_read on public.whatsapp_contacts for select to authenticated
using (public.staff_has_permission('whatsapp.manage'));
drop policy if exists ce_whatsapp_conversations_read on public.whatsapp_conversations;
create policy ce_whatsapp_conversations_read on public.whatsapp_conversations for select to authenticated
using (public.staff_has_permission('whatsapp.manage'));
drop policy if exists ce_whatsapp_messages_read on public.whatsapp_messages;
create policy ce_whatsapp_messages_read on public.whatsapp_messages for select to authenticated
using (public.staff_has_permission('whatsapp.manage'));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('whatsapp-media','whatsapp-media',false,20971520,array[
  'image/jpeg','image/png','image/webp','image/gif','audio/ogg','audio/mpeg','audio/mp4','audio/webm',
  'video/mp4','application/pdf','text/plain','application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
]) on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists ce_whatsapp_media_read on storage.objects;
create policy ce_whatsapp_media_read on storage.objects for select to authenticated
using (bucket_id='whatsapp-media' and public.staff_has_permission('whatsapp.manage'));

do $$begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='whatsapp_conversations') then
  alter publication supabase_realtime add table public.whatsapp_conversations;
 end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='whatsapp_messages') then
  alter publication supabase_realtime add table public.whatsapp_messages;
 end if;
exception when undefined_object then null;end$$;

revoke all on function public.ce_whatsapp_claim_send_slot() from public, anon;
grant execute on function public.ce_whatsapp_claim_send_slot() to authenticated, service_role;

-- The prior policy allowed every account whose profile said `staff` to read
-- every operational event. Require the explicit operational permission instead.
do $$begin
 if to_regclass('public.order_operational_events') is not null then
  drop policy if exists order_operational_events_participant_read on public.order_operational_events;
  create policy order_operational_events_participant_read
  on public.order_operational_events for select to authenticated
  using (exists (
    select 1 from public.orders o
    where o.id = order_id and (
      o.client_id = (select auth.uid())
      or o.courier_id in (select c.id from public.couriers c where c.user_id = (select auth.uid()))
      or o.company_id in (select c.id from public.companies c where c.owner_id = (select auth.uid()))
      or public.staff_has_permission('operations.view')
    )
  ));
 end if;
end$$;
