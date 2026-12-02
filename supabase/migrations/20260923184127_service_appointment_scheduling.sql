create extension if not exists btree_gist with schema extensions;

alter table public.orders
  add column if not exists scheduled_start_at timestamptz,
  add column if not exists scheduled_end_at timestamptz,
  add column if not exists service_timezone text not null default 'America/Sao_Paulo';

alter table public.orders drop constraint if exists orders_service_schedule_pair_check;
alter table public.orders add constraint orders_service_schedule_pair_check check (
  (scheduled_start_at is null and scheduled_end_at is null)
  or
  (fulfillment_type = 'service' and scheduled_end_at > scheduled_start_at)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_no_overlapping_service_appointments'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders add constraint orders_no_overlapping_service_appointments
      exclude using gist (
        company_id with =,
        tstzrange(scheduled_start_at, scheduled_end_at, '[)') with &&
      )
      where (fulfillment_type = 'service' and status <> 'cancelled'
        and scheduled_start_at is not null and scheduled_end_at is not null);
  end if;
end;
$$;

create index if not exists orders_service_schedule_company_idx
  on public.orders (company_id, scheduled_start_at)
  where fulfillment_type = 'service' and status <> 'cancelled';

create or replace function public.validate_service_appointment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_company public.companies%rowtype;
  v_local_start timestamp;
  v_local_end timestamp;
  v_open time;
  v_close time;
  v_day integer;
begin
  if new.fulfillment_type <> 'service' then
    new.scheduled_start_at := null;
    new.scheduled_end_at := null;
    return new;
  end if;

  if new.scheduled_start_at is null or new.scheduled_end_at is null then
    raise exception 'Escolha uma data e um horario para o servico';
  end if;
  if new.scheduled_start_at < now() + interval '30 minutes' then
    raise exception 'O agendamento deve ter pelo menos 30 minutos de antecedencia';
  end if;
  if new.scheduled_end_at <= new.scheduled_start_at
     or new.scheduled_end_at - new.scheduled_start_at > interval '12 hours' then
    raise exception 'Duracao de servico invalida';
  end if;

  select * into v_company from public.companies where id = new.company_id;
  if not found or v_company.status <> 'aprovado' or not coalesce(v_company.is_open, false) then
    raise exception 'O estabelecimento nao esta disponivel para agendamentos';
  end if;

  v_local_start := new.scheduled_start_at at time zone new.service_timezone;
  v_local_end := new.scheduled_end_at at time zone new.service_timezone;
  v_open := coalesce(v_company.opening_time, time '08:00');
  v_close := coalesce(v_company.closing_time, time '18:00');
  v_day := extract(dow from v_local_start)::integer;

  if v_local_start::date <> v_local_end::date then
    raise exception 'O atendimento deve iniciar e terminar no mesmo dia';
  end if;
  if not (v_day = any(coalesce(v_company.days_open, array[1,2,3,4,5]))) then
    raise exception 'O estabelecimento nao atende no dia escolhido';
  end if;
  if v_close <= v_open or v_local_start::time < v_open or v_local_end::time > v_close then
    raise exception 'Horario fora do periodo de atendimento';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_service_appointment() from public, anon, authenticated;

drop trigger if exists validate_service_appointment_trigger on public.orders;
create trigger validate_service_appointment_trigger
before insert or update of company_id, fulfillment_type, scheduled_start_at, scheduled_end_at
on public.orders
for each row execute function public.validate_service_appointment();

create or replace function public.get_service_available_slots(
  p_company_id uuid,
  p_date date,
  p_duration_minutes integer
)
returns table(slot_start timestamptz, slot_end timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company public.companies%rowtype;
  v_open timestamptz;
  v_close timestamptz;
  v_duration interval;
  v_day integer;
begin
  if (select auth.uid()) is null then
    raise exception 'Usuario nao autenticado';
  end if;
  if p_duration_minutes < 15 or p_duration_minutes > 720 then
    raise exception 'Duracao de servico invalida';
  end if;
  if p_date < (now() at time zone 'America/Sao_Paulo')::date
     or p_date > (now() at time zone 'America/Sao_Paulo')::date + 90 then
    raise exception 'Data fora do periodo permitido';
  end if;

  select * into v_company from public.companies where id = p_company_id;
  if not found or v_company.status <> 'aprovado' or not coalesce(v_company.is_open, false) then
    return;
  end if;

  v_day := extract(dow from p_date)::integer;
  if not (v_day = any(coalesce(v_company.days_open, array[1,2,3,4,5]))) then
    return;
  end if;

  v_open := (p_date + coalesce(v_company.opening_time, time '08:00')) at time zone 'America/Sao_Paulo';
  v_close := (p_date + coalesce(v_company.closing_time, time '18:00')) at time zone 'America/Sao_Paulo';
  v_duration := make_interval(mins => p_duration_minutes);
  if v_close <= v_open then return; end if;

  return query
  select candidate as slot_start, candidate + v_duration as slot_end
  from generate_series(v_open, v_close - v_duration, interval '30 minutes') candidate
  where candidate >= now() + interval '30 minutes'
    and not exists (
      select 1
      from public.orders existing
      where existing.company_id = p_company_id
        and existing.fulfillment_type = 'service'
        and existing.status <> 'cancelled'
        and existing.scheduled_start_at is not null
        and existing.scheduled_end_at is not null
        and tstzrange(existing.scheduled_start_at, existing.scheduled_end_at, '[)')
            && tstzrange(candidate, candidate + v_duration, '[)')
    )
  order by candidate;
end;
$$;

revoke all on function public.get_service_available_slots(uuid, date, integer) from public, anon;
grant execute on function public.get_service_available_slots(uuid, date, integer) to authenticated;

comment on column public.orders.scheduled_start_at is 'Inicio confirmado do atendimento de servico.';
comment on column public.orders.scheduled_end_at is 'Fim previsto do atendimento; participa do bloqueio de conflitos.';
comment on function public.get_service_available_slots(uuid, date, integer) is 'Retorna somente horarios validos, futuros e livres dentro do funcionamento da empresa.';

notify pgrst, 'reload schema';

