-- Vinculos de catalogo externo, isolados por loja e origem.
create table if not exists public.developer_product_import_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  source text not null check (length(source) between 2 and 60),
  external_id text not null check (length(external_id) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (company_id, source, external_id)
);
create index if not exists developer_product_import_links_product_idx on public.developer_product_import_links(product_id);
alter table public.developer_product_import_links enable row level security;
revoke all on public.developer_product_import_links from anon, authenticated;
grant all on public.developer_product_import_links to service_role;
