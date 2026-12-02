alter table public.orders drop constraint if exists orders_no_overlapping_service_appointments;
alter table public.orders add constraint orders_no_overlapping_service_appointments
  exclude using gist (
    company_id with =,
    tstzrange(scheduled_start_at, scheduled_end_at, '[)') with &&
  )
  where (fulfillment_type = 'service' and status <> 'cancelled'
    and scheduled_start_at is not null and scheduled_end_at is not null);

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
  if (select auth.uid()) is null then raise exception 'Usuario nao autenticado'; end if;
  if p_duration_minutes < 15 or p_duration_minutes > 720 then raise exception 'Duracao de servico invalida'; end if;
  if p_date < (now() at time zone 'America/Sao_Paulo')::date
     or p_date > (now() at time zone 'America/Sao_Paulo')::date + 90 then
    raise exception 'Data fora do periodo permitido';
  end if;

  select * into v_company from public.companies where id = p_company_id;
  if not found or v_company.status <> 'aprovado' or not coalesce(v_company.is_open, false) then return; end if;

  v_day := extract(dow from p_date)::integer;
  if not (v_day = any(coalesce(v_company.days_open, array[1,2,3,4,5]))) then return; end if;

  v_open := (p_date + coalesce(v_company.opening_time, time '08:00')) at time zone 'America/Sao_Paulo';
  v_close := (p_date + coalesce(v_company.closing_time, time '18:00')) at time zone 'America/Sao_Paulo';
  v_duration := make_interval(mins => p_duration_minutes);
  if v_close <= v_open then return; end if;

  return query
  select candidate, candidate + v_duration
  from generate_series(v_open, v_close - v_duration, interval '30 minutes') candidate
  where candidate >= now() + interval '30 minutes'
    and not exists (
      select 1 from public.orders existing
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

