alter table public.external_integration_connections
  add column if not exists access_source text not null default 'city_express'
  check (access_source in ('city_express', 'comzyra_pro', 'comzyra_permanent'));

alter table public.external_integration_states
  add column if not exists authorization_mode text not null default 'city_express'
  check (authorization_mode in ('city_express', 'comzyra_pro'));
