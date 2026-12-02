-- Operational prospecting lists for the internal WhatsApp CRM.
-- Imports are written in bounded batches through the authenticated Edge Function.

create table if not exists public.whatsapp_prospect_lists (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references public.whatsapp_instances(id) on delete cascade,
  name text not null check (length(name) between 1 and 160),
  source_file_name text,
  status text not null default 'active' check (status in ('active','archived')),
  row_count integer not null default 0 check (row_count >= 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whatsapp_prospects (
  id bigint generated always as identity primary key,
  list_id uuid not null references public.whatsapp_prospect_lists(id) on delete cascade,
  instance_id uuid not null references public.whatsapp_instances(id) on delete cascade,
  source_row integer not null check (source_row > 0),
  name text not null check (length(name) between 1 and 160),
  establishment text not null default '' check (length(establishment) <= 200),
  phone_number text check (phone_number is null or phone_number ~ '^[0-9]{8,20}$'),
  city text not null default '' check (length(city) <= 120),
  segment text not null default '' check (length(segment) <= 120),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  contact_status text not null default 'pending' check (contact_status in (
    'pending','contacted','no_whatsapp','no_number','no_answer','responded',
    'interested','not_interested','follow_up','converted'
  )),
  whatsapp_status text not null default 'unknown' check (whatsapp_status in ('unknown','valid','invalid','no_number')),
  assigned_to uuid references auth.users(id) on delete set null,
  notes text not null default '' check (length(notes) <= 5000),
  follow_up_at timestamptz,
  last_contacted_at timestamptz,
  whatsapp_contact_id uuid references public.whatsapp_contacts(id) on delete set null,
  conversation_id uuid references public.whatsapp_conversations(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (list_id, source_row)
);

create index if not exists whatsapp_prospect_lists_instance_idx
  on public.whatsapp_prospect_lists(instance_id, status, created_at desc);
create index if not exists whatsapp_prospects_list_status_idx
  on public.whatsapp_prospects(list_id, contact_status, id);
create index if not exists whatsapp_prospects_assignee_active_idx
  on public.whatsapp_prospects(assigned_to, contact_status, id)
  where assigned_to is not null and contact_status not in ('converted','not_interested','no_whatsapp','no_number');
create index if not exists whatsapp_prospects_follow_up_idx
  on public.whatsapp_prospects(follow_up_at, id)
  where follow_up_at is not null and contact_status = 'follow_up';
create index if not exists whatsapp_prospects_phone_idx
  on public.whatsapp_prospects(instance_id, phone_number)
  where phone_number is not null;

drop trigger if exists ce_whatsapp_prospect_lists_touch on public.whatsapp_prospect_lists;
create trigger ce_whatsapp_prospect_lists_touch before update on public.whatsapp_prospect_lists
for each row execute function private.ce_whatsapp_touch();
drop trigger if exists ce_whatsapp_prospects_touch on public.whatsapp_prospects;
create trigger ce_whatsapp_prospects_touch before update on public.whatsapp_prospects
for each row execute function private.ce_whatsapp_touch();

alter table public.whatsapp_prospect_lists enable row level security;
alter table public.whatsapp_prospects enable row level security;

revoke all on public.whatsapp_prospect_lists, public.whatsapp_prospects from anon, authenticated;
grant select, insert, update on public.whatsapp_prospect_lists, public.whatsapp_prospects to authenticated;
grant all on public.whatsapp_prospect_lists, public.whatsapp_prospects to service_role;
grant usage, select on sequence public.whatsapp_prospects_id_seq to authenticated, service_role;

drop policy if exists ce_whatsapp_prospect_lists_read on public.whatsapp_prospect_lists;
create policy ce_whatsapp_prospect_lists_read on public.whatsapp_prospect_lists
for select to authenticated using ((select public.staff_has_permission('whatsapp.manage')));

drop policy if exists ce_whatsapp_prospect_lists_insert on public.whatsapp_prospect_lists;
create policy ce_whatsapp_prospect_lists_insert on public.whatsapp_prospect_lists
for insert to authenticated with check ((select public.staff_has_permission('whatsapp.manage')));

drop policy if exists ce_whatsapp_prospect_lists_update on public.whatsapp_prospect_lists;
create policy ce_whatsapp_prospect_lists_update on public.whatsapp_prospect_lists
for update to authenticated
using ((select public.staff_has_permission('whatsapp.manage')))
with check ((select public.staff_has_permission('whatsapp.manage')));

drop policy if exists ce_whatsapp_prospects_read on public.whatsapp_prospects;
create policy ce_whatsapp_prospects_read on public.whatsapp_prospects
for select to authenticated using ((select public.staff_has_permission('whatsapp.manage')));

drop policy if exists ce_whatsapp_prospects_insert on public.whatsapp_prospects;
create policy ce_whatsapp_prospects_insert on public.whatsapp_prospects
for insert to authenticated with check ((select public.staff_has_permission('whatsapp.manage')));

drop policy if exists ce_whatsapp_prospects_update on public.whatsapp_prospects;
create policy ce_whatsapp_prospects_update on public.whatsapp_prospects
for update to authenticated
using ((select public.staff_has_permission('whatsapp.manage')))
with check ((select public.staff_has_permission('whatsapp.manage')));
