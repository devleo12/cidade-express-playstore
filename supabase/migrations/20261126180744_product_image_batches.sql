create table public.ce_product_image_batches (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  product_ids uuid[] not null,
  provider_batch_id text unique,
  status text not null default 'submitting'
    check (status in ('submitting', 'queued', 'completed', 'failed')),
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (cardinality(product_ids) between 1 and 50)
);

create unique index ce_product_image_batches_active_company
  on public.ce_product_image_batches (company_id)
  where status in ('submitting', 'queued');
create index ce_product_image_batches_history
  on public.ce_product_image_batches (company_id, created_at desc);

alter table public.ce_product_image_batches enable row level security;
revoke all on public.ce_product_image_batches from public, anon, authenticated;
grant select, insert, update on public.ce_product_image_batches to service_role;
