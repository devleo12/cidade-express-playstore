-- Local-only migration. Do not apply to production without an approved rollout.
-- Existing buckets and URLs are intentionally preserved.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'marketplace-images', 'marketplace-images', true, 8388608,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- No client INSERT/UPDATE/DELETE policy is created. New files are written only
-- by the media-upload Edge Function after signature and authorization checks.

alter table public.companies
  add column if not exists logo_image_meta jsonb,
  add column if not exists banner_image_meta jsonb;
alter table public.products add column if not exists image_meta jsonb;
alter table public.profiles add column if not exists avatar_image_meta jsonb;
alter table public.users add column if not exists avatar_image_meta jsonb;
alter table public.ce_market_stories add column if not exists media_meta jsonb;
alter table public.ce_market_ads add column if not exists media_meta jsonb;
alter table public.ce_product_media add column if not exists media_meta jsonb;

do $$
declare target record;
begin
  for target in select * from (values
    ('companies', 'logo_image_meta'), ('companies', 'banner_image_meta'),
    ('products', 'image_meta'), ('profiles', 'avatar_image_meta'),
    ('users', 'avatar_image_meta'), ('ce_market_stories', 'media_meta'),
    ('ce_market_ads', 'media_meta'), ('ce_product_media', 'media_meta')
  ) as fields(table_name, column_name)
  loop
    execute format('alter table public.%I drop constraint if exists %I', target.table_name, target.table_name || '_' || target.column_name || '_object');
    execute format('alter table public.%I add constraint %I check (%I is null or jsonb_typeof(%I) = ''object'')', target.table_name, target.table_name || '_' || target.column_name || '_object', target.column_name, target.column_name);
  end loop;
end $$;

create table if not exists private.media_upload_rate_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0 check (request_count >= 0)
);
alter table private.media_upload_rate_limits enable row level security;

create table if not exists private.media_upload_usage (
  scope_id uuid primary key,
  used_bytes bigint not null default 0 check (used_bytes >= 0),
  updated_at timestamptz not null default now()
);
alter table private.media_upload_usage enable row level security;

create or replace function public.ce_claim_media_upload_slot(p_user_id uuid, p_limit integer default 30, p_window_seconds integer default 600)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare allowed boolean;
begin
  if p_user_id is null or p_limit < 1 or p_window_seconds < 60 then return false; end if;
  insert into private.media_upload_rate_limits(user_id, window_started_at, request_count)
  values (p_user_id, now(), 1)
  on conflict (user_id) do update set
    window_started_at = case when private.media_upload_rate_limits.window_started_at < now() - make_interval(secs => p_window_seconds) then now() else private.media_upload_rate_limits.window_started_at end,
    request_count = case when private.media_upload_rate_limits.window_started_at < now() - make_interval(secs => p_window_seconds) then 1 else private.media_upload_rate_limits.request_count + 1 end
  returning request_count <= p_limit into allowed;
  return allowed;
end $$;

create or replace function public.ce_reserve_media_quota(p_scope_id uuid, p_bytes bigint, p_max_bytes bigint default 2147483648)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare total bigint;
begin
  if p_scope_id is null or p_bytes < 1 or p_max_bytes < p_bytes then return false; end if;
  insert into private.media_upload_usage(scope_id, used_bytes)
  values (p_scope_id, p_bytes)
  on conflict (scope_id) do update set used_bytes = private.media_upload_usage.used_bytes + excluded.used_bytes, updated_at = now()
  returning used_bytes into total;
  if total > p_max_bytes then
    update private.media_upload_usage set used_bytes = greatest(0, used_bytes - p_bytes), updated_at = now() where scope_id = p_scope_id;
    return false;
  end if;
  return true;
end $$;

create or replace function public.ce_release_media_quota(p_scope_id uuid, p_bytes bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.media_upload_usage set used_bytes = greatest(0, used_bytes - greatest(p_bytes, 0)), updated_at = now() where scope_id = p_scope_id;
$$;

revoke all on function public.ce_claim_media_upload_slot(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.ce_reserve_media_quota(uuid, bigint, bigint) from public, anon, authenticated;
revoke all on function public.ce_release_media_quota(uuid, bigint) from public, anon, authenticated;
grant execute on function public.ce_claim_media_upload_slot(uuid, integer, integer) to service_role;
grant execute on function public.ce_reserve_media_quota(uuid, bigint, bigint) to service_role;
grant execute on function public.ce_release_media_quota(uuid, bigint) to service_role;
