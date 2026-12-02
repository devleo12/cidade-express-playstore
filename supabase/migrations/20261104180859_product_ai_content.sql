alter table public.products
  add column if not exists short_description text;

comment on column public.products.short_description is
  'Resumo comercial curto exibido nos cards e sugerido opcionalmente pela automação de conteúdo.';
