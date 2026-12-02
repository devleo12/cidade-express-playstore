-- Reexecutável: substitui somente o trigger de novos cadastros.
-- Nenhuma conta existente ou saldo é alterado. Validar em homologação antes de aplicar.
begin;
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_cpf text;
  v_cnpj text;
  v_user_type text;
  v_name text;
  v_duplicate_cpf boolean := false;
begin
  -- app_metadata is writable only by trusted administration, never by signup.
  v_user_type := case
    when new.raw_app_meta_data->>'account_role' = 'principal_admin' then 'admin'
    when new.raw_app_meta_data->>'account_role' = 'staff' then 'staff'
    when new.raw_user_meta_data->>'user_type' in ('client', 'company', 'courier')
      then new.raw_user_meta_data->>'user_type'
    else 'client'
  end;
  v_name := coalesce(nullif(new.raw_user_meta_data->>'name',''), nullif(trim(coalesce(new.raw_user_meta_data->>'first_name','') || ' ' || coalesce(new.raw_user_meta_data->>'last_name','')), ''), split_part(new.email,'@',1));
  v_cpf := nullif(regexp_replace(coalesce(new.raw_user_meta_data->>'cpf',''), '[^0-9]', '', 'g'), '');
  v_cnpj := nullif(regexp_replace(coalesce(new.raw_user_meta_data->>'cnpj',''), '[^0-9]', '', 'g'), '');

  if v_cpf is not null then
    select exists(select 1 from public.users where cpf = v_cpf and user_type = v_user_type and id <> new.id) into v_duplicate_cpf;
  end if;

  insert into public.users (
    id, email, name, user_type, cpf, phone, city, state, latitude, longitude,
    address, city_locked, is_blocked, created_at, updated_at
  ) values (
    new.id, new.email, v_name, v_user_type,
    case when v_duplicate_cpf then null else v_cpf end,
    nullif(new.raw_user_meta_data->>'phone',''),
    nullif(new.raw_user_meta_data->>'city',''),
    nullif(upper(new.raw_user_meta_data->>'state'),''),
    nullif(new.raw_user_meta_data->>'latitude','')::numeric,
    nullif(new.raw_user_meta_data->>'longitude','')::numeric,
    nullif(new.raw_user_meta_data->>'address',''),
    coalesce(nullif(new.raw_user_meta_data->>'city','') is not null, false),
    v_duplicate_cpf,
    now(), now()
  ) on conflict (id) do update set
    email = excluded.email,
    name = coalesce(excluded.name, public.users.name),
    user_type = coalesce(excluded.user_type, public.users.user_type),
    phone = coalesce(excluded.phone, public.users.phone),
    city = coalesce(excluded.city, public.users.city),
    state = coalesce(excluded.state, public.users.state),
    latitude = coalesce(excluded.latitude, public.users.latitude),
    longitude = coalesce(excluded.longitude, public.users.longitude),
    address = coalesce(excluded.address, public.users.address),
    city_locked = public.users.city_locked or excluded.city_locked,
    updated_at = now();

  insert into public.profiles (
    id, first_name, last_name, email, phone, cpf, postal_code, address,
    address_number, address_complement, neighborhood, city, state, updated_at
  ) values (
    new.id,
    nullif(new.raw_user_meta_data->>'first_name',''),
    nullif(new.raw_user_meta_data->>'last_name',''),
    new.email,
    nullif(new.raw_user_meta_data->>'phone',''),
    case when v_duplicate_cpf then null else v_cpf end,
    nullif(new.raw_user_meta_data->>'cep',''),
    nullif(new.raw_user_meta_data->>'address',''),
    nullif(new.raw_user_meta_data->>'address_number',''),
    nullif(new.raw_user_meta_data->>'address_complement',''),
    nullif(new.raw_user_meta_data->>'neighborhood',''),
    nullif(new.raw_user_meta_data->>'city',''),
    nullif(upper(new.raw_user_meta_data->>'state'),''),
    now()
  ) on conflict (id) do update set
    email = excluded.email,
    phone = coalesce(excluded.phone, public.profiles.phone),
    postal_code = coalesce(excluded.postal_code, public.profiles.postal_code),
    address = coalesce(excluded.address, public.profiles.address),
    address_number = coalesce(excluded.address_number, public.profiles.address_number),
    address_complement = coalesce(excluded.address_complement, public.profiles.address_complement),
    neighborhood = coalesce(excluded.neighborhood, public.profiles.neighborhood),
    city = coalesce(excluded.city, public.profiles.city),
    state = coalesce(excluded.state, public.profiles.state),
    updated_at = now();

  if v_duplicate_cpf then
    insert into public.fraud_logs (user_id, event, description)
    values (new.id, 'duplicate_cpf', 'Tentativa de cadastro com CPF já utilizado')
    on conflict do nothing;
  end if;

  if v_user_type = 'company' then
    insert into public.companies (owner_id, name, legal_name, cnpj, category, phone, email, address, city, state, cep, status)
    values (
      new.id,
      coalesce(nullif(new.raw_user_meta_data->>'company_name',''), v_name),
      nullif(new.raw_user_meta_data->>'legal_name',''),
      v_cnpj,
      coalesce(nullif(new.raw_user_meta_data->>'category',''),'outro'),
      nullif(new.raw_user_meta_data->>'company_phone',''),
      nullif(new.raw_user_meta_data->>'company_email',''),
      nullif(new.raw_user_meta_data->>'address',''),
      nullif(new.raw_user_meta_data->>'city',''),
      nullif(upper(new.raw_user_meta_data->>'state'),''),
      nullif(new.raw_user_meta_data->>'cep',''),
      'pendente'
    ) on conflict (owner_id) do update set
      cnpj = coalesce(excluded.cnpj, public.companies.cnpj);
  elsif v_user_type = 'courier' then
    insert into public.couriers (user_id, vehicle_type, nome, telefone, cpf, city, state, latitude, longitude)
    values (new.id, coalesce(nullif(new.raw_user_meta_data->>'vehicle_type',''),'motorcycle'), v_name, nullif(new.raw_user_meta_data->>'phone',''), case when v_duplicate_cpf then null else v_cpf end, nullif(new.raw_user_meta_data->>'city',''), nullif(upper(new.raw_user_meta_data->>'state'),''), nullif(new.raw_user_meta_data->>'latitude','')::numeric, nullif(new.raw_user_meta_data->>'longitude','')::numeric)
    on conflict (user_id) do nothing;
  end if;

  return new;
exception when others then
  insert into public.registration_errors (user_id, error_message, created_at)
  values (new.id, sqlerrm, now());
  raise;
end;
$function$;


revoke all on function public.handle_new_user() from public, anon, authenticated;
commit;
