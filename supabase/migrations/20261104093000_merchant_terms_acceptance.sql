alter table public.companies
  add column if not exists merchant_terms_accepted_at timestamptz,
  add column if not exists merchant_terms_version text;

comment on column public.companies.merchant_terms_accepted_at is
  'Horário do servidor em que o lojista aceitou eletronicamente os termos de adesão.';

create or replace function public.record_merchant_terms_acceptance()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if new.raw_user_meta_data->>'user_type' = 'company'
     and coalesce((new.raw_user_meta_data->>'merchant_terms_accepted')::boolean, false) then
    update public.companies
       set merchant_terms_accepted_at = coalesce(merchant_terms_accepted_at, now()),
           merchant_terms_version = coalesce(nullif(new.raw_user_meta_data->>'merchant_terms_version', ''), '1.0-2026-11-03')
     where owner_id = new.id;
  end if;
  return new;
end;
$function$;

drop trigger if exists zz_record_merchant_terms_acceptance on auth.users;
create trigger zz_record_merchant_terms_acceptance
after insert on auth.users
for each row execute function public.record_merchant_terms_acceptance();

revoke all on function public.record_merchant_terms_acceptance() from public;
