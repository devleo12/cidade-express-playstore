-- Permite aceitar o pagamento mesmo quando a loja ainda nao possui subconta.
-- Nesse caso o valor bruto da loja permanece como obrigacao da plataforma e
-- nao pode ser confundido com receita livre do Cidade Express.
alter table public.payment_allocations
  add column if not exists payout_route text not null default 'SUBACCOUNT_SPLIT'
    check (payout_route in ('SUBACCOUNT_SPLIT', 'PLATFORM_CUSTODY')),
  add column if not exists store_subaccount_required boolean not null default false,
  add column if not exists store_payout_status text not null default 'SPLIT_PENDING'
    check (store_payout_status in (
      'SPLIT_PENDING', 'SPLIT_SENT', 'PENDING_SUBACCOUNT',
      'TRANSFER_PENDING', 'PAID', 'CANCELLED'
    ));

create index if not exists payment_allocations_store_payout_idx
  on public.payment_allocations(store_payout_status, updated_at desc);

comment on column public.payment_allocations.payout_route is
  'SUBACCOUNT_SPLIT envia no pagamento; PLATFORM_CUSTODY mantem o valor da loja na conta principal como obrigacao.';
comment on column public.payment_allocations.store_subaccount_required is
  'Verdadeiro quando a loja precisa criar/vincular subconta antes de receber.';
comment on column public.payment_allocations.store_payout_status is
  'Estado independente do repasse devido a loja.';

-- A versao anterior calculava o resultado da plataforma usando somente o
-- split efetivamente enviado. Em custodia, company_split_actual e zero, mas
-- company_gross_expected continua sendo dinheiro devido a loja.
create or replace function public.process_order_split(p_order_id uuid, p_paid_amount numeric default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_order record; v_alloc record; v_courier_user uuid; v_wallet_id uuid;
  v_courier numeric; v_company numeric; v_platform numeric; v_net numeric;
begin
  select id, courier_id, total_price, delivery_fee into v_order
    from public.orders where id = p_order_id for update;
  if not found then raise exception 'Pedido % nao encontrado', p_order_id; end if;
  if p_paid_amount is not null and abs(p_paid_amount-v_order.total_price)>0.01 then
    raise exception 'Valor pago diverge do pedido';
  end if;

  select * into v_alloc from public.payment_allocations where order_id=p_order_id;
  if v_alloc.provider_net_amount is null then
    raise exception 'netValue do provedor ainda nao conciliado';
  end if;

  v_net := v_alloc.provider_net_amount;
  v_company := case
    when v_alloc.payout_route = 'PLATFORM_CUSTODY'
      then round(coalesce(v_alloc.company_gross_expected,0),2)
    else round(coalesce(v_alloc.company_split_actual,0),2)
  end;
  v_courier := round(coalesce(v_order.delivery_fee,0),2);
  v_platform := round(v_net-v_company-v_courier,2);

  if v_platform < 0 then
    raise exception 'Valor liquido insuficiente para cobrir as obrigacoes do pedido';
  end if;

  update public.payment_allocations set
    platform_net_actual=v_platform,
    reconciliation_difference=round(v_net-v_company-v_courier-v_platform,2),
    status='CONFIRMED', provider_reconciled_at=now(), updated_at=now()
    where order_id=p_order_id;

  insert into public.platform_fees(order_id,valor_plataforma,valor_empresa,valor_entregador)
    values(p_order_id,v_platform,v_company,v_courier) on conflict(order_id) do update set
      valor_plataforma=excluded.valor_plataforma, valor_empresa=excluded.valor_empresa,
      valor_entregador=excluded.valor_entregador;

  -- A loja recebe via split ou por transferencia posterior da obrigacao em
  -- custodia. Nunca criar credito duplicado na wallet local da empresa.
  if v_order.courier_id is not null and v_courier>0 then
    select user_id into v_courier_user from public.couriers where id=v_order.courier_id;
    if v_courier_user is not null then
      v_wallet_id := public.ensure_wallet(v_courier_user);
      if not exists(select 1 from public.wallet_transactions where order_id=p_order_id and wallet_id=v_wallet_id and type='credit') then
        perform public.increment_wallet_balance(v_wallet_id,v_courier);
        insert into public.wallet_transactions(wallet_id,type,amount,description,order_id,status)
          values(v_wallet_id,'credit',v_courier,'Entrega integral - Pedido #'||left(p_order_id::text,8),p_order_id,'completed');
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'status','processed','provider_net',v_net,'empresa',v_company,
    'entregador',v_courier,'plataforma',v_platform,
    'payout_route',v_alloc.payout_route
  );
end $$;

revoke execute on function public.process_order_split(uuid,numeric) from public,anon,authenticated;
grant execute on function public.process_order_split(uuid,numeric) to service_role;
