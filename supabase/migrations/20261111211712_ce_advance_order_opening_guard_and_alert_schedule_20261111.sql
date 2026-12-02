CREATE OR REPLACE FUNCTION private.guard_advance_order()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $function$
declare v_company public.companies%rowtype;
begin
  if new.is_advance_order and (tg_op = 'INSERT' or not old.is_advance_order) then
    select * into v_company from public.companies where id = new.company_id;
    if not found or v_company.status <> 'aprovado' or not v_company.accept_orders_outside_hours then
      raise exception 'ADVANCE_ORDER_NOT_ALLOWED' using errcode = 'P0001';
    end if;
    if new.advance_consent_at is null or nullif(btrim(new.advance_consent_version), '') is null then
      raise exception 'ADVANCE_ORDER_CONSENT_REQUIRED' using errcode = '23514';
    end if;
    new.advance_resolution_status := 'awaiting_opening';
  end if;
  if new.is_advance_order and new.status = 'accepted_by_store' and old.status is distinct from new.status then
    if new.expected_store_open_at is null or now() < new.expected_store_open_at then
      raise exception 'Pedido antecipado só pode ser aceito após a abertura prevista' using errcode='P0001';
    end if;
    if not exists (select 1 from public.companies c where c.id=new.company_id and c.status='aprovado' and c.is_open=true) then
      raise exception 'Abra o estabelecimento antes de confirmar os pedidos antecipados' using errcode='P0001';
    end if;
    new.advance_resolution_status := 'accepted';
    new.advance_resolved_at := coalesce(new.advance_resolved_at, now());
  end if;
  if new.is_advance_order
     and (new.courier_id is distinct from old.courier_id or new.status in ('waiting_courier','out_for_delivery'))
     and new.advance_resolution_status <> 'accepted' then
    raise exception 'ADVANCE_ORDER_NOT_ACCEPTED' using errcode = 'P0001';
  end if;
  return new;
end;
$function$;
CREATE INDEX IF NOT EXISTS ce_orders_advance_open_alert_idx
ON public.orders(expected_store_open_at,advance_resolution_status)
WHERE is_advance_order IS TRUE AND payment_status='paid' AND status='paid';
SELECT cron.schedule('ce-advance-order-alerts-5m','*/5 * * * *',
  'select * from private.process_advance_order_alerts(now(),100)');
