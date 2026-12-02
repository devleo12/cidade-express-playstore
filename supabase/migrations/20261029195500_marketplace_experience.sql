-- Cidade Express Marketplace Experience. Apply in staging first; this file does not change checkout/payment logic.
create table if not exists public.ce_market_stories(
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete cascade,
 media_url text not null, media_type text not null check(media_type in ('image','video')),
 caption text check(char_length(caption)<=250), is_active boolean not null default true,
 created_at timestamptz not null default now(),expires_at timestamptz not null default(now()+interval '24 hours'),
 check(expires_at<=created_at+interval '24 hours')
);
create index if not exists ce_market_stories_active_idx on public.ce_market_stories(company_id,expires_at desc) where is_active;
create table if not exists public.ce_market_ads(
 id uuid primary key default gen_random_uuid(),company_id uuid not null references public.companies(id) on delete cascade,
 title text not null check(char_length(title)<=90),subtitle text check(char_length(subtitle)<=250),
 media_url text,media_type text not null default 'image' check(media_type in ('image','video')),
 is_active boolean not null default true,starts_at timestamptz not null default now(), ends_at timestamptz not null default(now()+interval '7 days'),
 created_at timestamptz not null default now(),check(ends_at>starts_at)
);
create index if not exists ce_market_ads_active_idx on public.ce_market_ads(company_id,ends_at desc) where is_active;
create table if not exists public.ce_product_media(
 id uuid primary key default gen_random_uuid(),company_id uuid not null references public.companies(id) on delete cascade,
 product_id uuid not null references public.products(id) on delete cascade,
 url text not null,media_type text not null check(media_type in ('image','video')),
 sort_order integer not null default 0 check(sort_order between 0 and 4),created_at timestamptz not null default now()
);
create index if not exists ce_product_media_product_idx on public.ce_product_media(product_id,sort_order);
create unique index if not exists ce_product_media_position_uniq on public.ce_product_media(product_id,sort_order);
-- Maximum one video per product, slots 0..4.
create unique index if not exists ce_product_media_one_video_idx on public.ce_product_media(product_id) where media_type='video';
create or replace function public.ce_media_product_company_guard() returns trigger language plpgsql set search_path=public as $$begin
 if not exists(select 1 from public.products where id=new.product_id and company_id=new.company_id) then raise exception 'Produto não pertence à loja';end if;
 return new;end$$;
drop trigger if exists ce_media_product_guard on public.ce_product_media;
create trigger ce_media_product_guard before insert or update on public.ce_product_media for each row execute function public.ce_media_product_company_guard();
revoke all on function public.ce_media_product_company_guard() from public,anon,authenticated;
-- RLS: publicly visible only for active registered stores; writes only by true company owner.
alter table public.ce_market_stories enable row level security;
alter table public.ce_market_ads enable row level security;
alter table public.ce_product_media enable row level security;
create policy ce_market_stories_read on public.ce_market_stories for select to authenticated using (
 (is_active and expires_at>now() and exists(select 1 from public.companies c where c.id=company_id and c.status='aprovado')) or
 exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid()))
);
create policy ce_market_stories_add on public.ce_market_stories for insert to authenticated with check(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_market_stories_change on public.ce_market_stories for update to authenticated using(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid()))) with check(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_market_stories_remove on public.ce_market_stories for delete to authenticated using(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_market_ads_read on public.ce_market_ads for select to authenticated using((is_active and starts_at<=now() and ends_at>now() and exists(select 1 from public.companies c where c.id=company_id and c.status='aprovado')) or exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_market_ads_add on public.ce_market_ads for insert to authenticated with check(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_market_ads_remove on public.ce_market_ads for delete to authenticated using(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_product_media_read on public.ce_product_media for select to authenticated using(exists(select 1 from public.companies c where c.id=company_id and (c.status='aprovado' or c.owner_id=(select auth.uid()))));
create policy ce_product_media_add on public.ce_product_media for insert to authenticated with check(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
create policy ce_product_media_remove on public.ce_product_media for delete to authenticated using(exists(select 1 from public.companies c where c.id=company_id and c.owner_id=(select auth.uid())));
grant select,insert,update,delete on public.ce_market_stories,public.ce_market_ads,public.ce_product_media to authenticated;
-- Public media bucket. Avoid uploading sensitive documents to this bucket.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('ce-market-media','ce-market-media',true,41943040,array['image/jpeg','image/png','image/webp','video/mp4','video/webm']) on conflict(id) do update set file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy ce_market_media_public_read on storage.objects for select to public using(bucket_id='ce-market-media');
create policy ce_market_media_owner_upload on storage.objects for insert to authenticated with check(bucket_id='ce-market-media' and exists(select 1 from public.companies c where c.id::text=(storage.foldername(name))[1] and c.owner_id=(select auth.uid())));
create policy ce_market_media_owner_delete on storage.objects for delete to authenticated using(bucket_id='ce-market-media' and exists(select 1 from public.companies c where c.id::text=(storage.foldername(name))[1] and c.owner_id=(select auth.uid())));
