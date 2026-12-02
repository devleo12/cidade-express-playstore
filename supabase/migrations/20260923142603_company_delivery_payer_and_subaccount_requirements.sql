alter table public.companies add column if not exists delivery_payer text not null default 'client';
alter table public.companies drop constraint if exists companies_delivery_payer_check;
alter table public.companies add constraint companies_delivery_payer_check check (delivery_payer in ('client','company'));

