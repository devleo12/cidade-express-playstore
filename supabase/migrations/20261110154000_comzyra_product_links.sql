-- Cidade Express: only the backend integration-hub may mutate Comzyra-linked products.
create table if not exists public.comzyra_product_links (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 external_product_id uuid not null,
 city_product_id uuid not null references public.products(id) on delete cascade,
 source_hash text not null,
 last_synced_at timestamptz not null default now(),
 unique(company_id,external_product_id),
 unique(city_product_id)
);
create index if not exists idx_comzyra_product_links_company on public.comzyra_product_links(company_id);
alter table public.comzyra_product_links enable row level security;
revoke all on public.comzyra_product_links from anon, authenticated;
grant all on public.comzyra_product_links to service_role;
