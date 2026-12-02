alter table public.products
  add column if not exists item_type text not null default 'product',
  add column if not exists unit_label text,
  add column if not exists service_duration_minutes integer;

alter table public.products drop constraint if exists products_item_type_check;
alter table public.products
  add constraint products_item_type_check
  check (item_type in ('product', 'service'));

alter table public.products drop constraint if exists products_service_duration_check;
alter table public.products
  add constraint products_service_duration_check
  check (service_duration_minutes is null or service_duration_minutes > 0);

alter table public.order_items
  add column if not exists notes text;

alter table public.order_items drop constraint if exists order_items_notes_length_check;
alter table public.order_items
  add constraint order_items_notes_length_check
  check (notes is null or char_length(notes) <= 500);

comment on column public.products.item_type is
  'product para mercadorias/alimentos; service para serviços profissionais.';
comment on column public.products.unit_label is
  'Unidade de cobrança exibida ao cliente, por exemplo unidade, hora, diária ou consulta.';
comment on column public.order_items.notes is
  'Observações específicas do cliente para este item ou serviço.';

grant select on public.product_variations, public.product_addons to anon, authenticated;
grant insert, update, delete on public.product_variations, public.product_addons to authenticated;

notify pgrst, 'reload schema';

