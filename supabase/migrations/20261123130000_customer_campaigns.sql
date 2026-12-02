create table if not exists public.ce_customer_campaigns (
  id uuid primary key default gen_random_uuid(),
  placement text not null check (placement in ('home_hero','home_cards','search')),
  title text not null check (char_length(trim(title)) between 1 and 60),
  subtitle text not null default '' check (char_length(subtitle) <= 110),
  button_label text not null check (char_length(trim(button_label)) between 1 and 26),
  destination text not null check (
    destination ~ '^/(search|([?]category=[a-z_]+)?|store/[a-fA-F0-9-]{36}([?]product=[a-fA-F0-9-]{36})?(#ce-(offers|products))?)$'
  ),
  theme text not null default 'orange' check (theme in ('plum','teal','orange')),
  artwork_only boolean not null default false,
  desktop_image text,
  mobile_image text,
  square_image text,
  priority integer not null default 10 check (priority between 0 and 999),
  enabled boolean not null default false,
  starts_at timestamptz,
  ends_at timestamptz,
  check (starts_at is null or ends_at is null or ends_at > starts_at)
);

create index if not exists ce_customer_campaigns_display_idx
  on public.ce_customer_campaigns (placement, priority, id) where enabled;
alter table public.ce_customer_campaigns enable row level security;
revoke all on public.ce_customer_campaigns from public, anon, authenticated;
grant select, insert, update on public.ce_customer_campaigns to authenticated;

create policy ce_customer_campaigns_live_read on public.ce_customer_campaigns
  for select to authenticated using (
    enabled and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now())
  );
create policy ce_customer_campaigns_admin_read on public.ce_customer_campaigns
  for select to authenticated using ((select public.is_admin()));
create policy ce_customer_campaigns_admin_insert on public.ce_customer_campaigns
  for insert to authenticated with check ((select public.is_admin()));
create policy ce_customer_campaigns_admin_update on public.ce_customer_campaigns
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('ce-campaign-media','ce-campaign-media',true,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do nothing;
create policy ce_campaign_assets_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id='ce-campaign-media' and (select public.is_admin()));
create policy ce_campaign_assets_admin_select on storage.objects for select to authenticated
  using (bucket_id='ce-campaign-media' and (select public.is_admin()));
create policy ce_campaign_assets_admin_delete on storage.objects for delete to authenticated
  using (bucket_id='ce-campaign-media' and (select public.is_admin()));

insert into public.ce_customer_campaigns
 (id,placement,title,subtitle,button_label,destination,theme,desktop_image,mobile_image,square_image,priority,enabled)
values
 ('471a5775-be21-4f2e-81cf-94abc03a4601','home_hero','Seu almoço começa aqui','Escolha o que deu vontade e peça dos restaurantes da sua cidade.','Ver restaurantes','/?category=restaurante','plum','/campaigns/almoco-desktop.webp','/campaigns/almoco-mobile.webp','/campaigns/almoco-square.webp',10,true),
 ('471a5775-be21-4f2e-81cf-94abc03a4602','home_cards','Mercado do bairro','Encontre o que falta em casa.','Ver mercados','/?category=mercado','teal','/campaigns/mercado-desktop.webp','/campaigns/mercado-mobile.webp','/campaigns/mercado-square.webp',10,true),
 ('471a5775-be21-4f2e-81cf-94abc03a4603','home_cards','Bateu fome?','Escolha seu lanche favorito.','Ver lanchonetes','/?category=lanchonete','orange','/campaigns/lanche-desktop.webp','/campaigns/lanche-mobile.webp','/campaigns/lanche-square.webp',20,true),
 ('471a5775-be21-4f2e-81cf-94abc03a4604','search','Que tal um lanche?','Explore as lanchonetes da sua cidade.','Ver lanchonetes','/?category=lanchonete','orange','/campaigns/lanche-desktop.webp','/campaigns/lanche-mobile.webp','/campaigns/lanche-square.webp',10,true)
on conflict(id) do nothing;
