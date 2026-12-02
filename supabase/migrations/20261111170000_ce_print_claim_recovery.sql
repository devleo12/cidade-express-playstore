-- Permite recuperação de reserva órfã após 5 minutos e impede reservar pedidos não pagos.
-- A emissão pelo navegador não comprova conclusão física: 'claim' significa só reserva.
create or replace function public.ce_claim_order_print(p_order_id uuid, p_device_id text)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_company_id uuid;
  v_status text;
  v_payment_status text;
  v_device text := left(trim(coalesce(p_device_id,'')),160);
  v_claimed boolean := false;
begin
  if v_device = '' then raise exception 'Identificador de dispositivo inválido'; end if;
  select company_id,status,payment_status into v_company_id,v_status,v_payment_status from public.orders where id=p_order_id;
  if v_company_id is null or not (public.owns_company(v_company_id) or public.is_admin()) then
    raise exception 'Pedido sem permissão' using errcode='42501';
  end if;
  if v_status <> 'paid' or v_payment_status <> 'paid' then return false; end if;
  insert into public.order_print_claims(order_id,company_id,device_id,claimed_by)
  values(p_order_id,v_company_id,v_device,auth.uid())
  on conflict(order_id) do update set
    device_id=excluded.device_id,
    claimed_by=excluded.claimed_by,
    claimed_at=now()
  where public.order_print_claims.claimed_at < now()-interval '5 minutes';
  select device_id=v_device into v_claimed from public.order_print_claims where order_id=p_order_id;
  return coalesce(v_claimed,false);
end;
$$;
revoke all on function public.ce_claim_order_print(uuid,text) from public,anon;
grant execute on function public.ce_claim_order_print(uuid,text) to authenticated;
