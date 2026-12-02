-- Asaas e a fonte de verdade para caixa. O ledger local registra obrigacoes e
-- snapshots de conciliacao, mas nao cria saldo sacavel ficticio para lojas.
alter table public.payment_allocations
  add column if not exists provider_payment_status text,
  add column if not exists provider_split_status text,
  add column if not exists provider_split_id text,
  add column if not exists provider_reconciled_at timestamptz,
  add column if not exists platform_net_actual numeric(14,2),
  add column if not exists reconciliation_difference numeric(14,2);

create table if not exists public.provider_balance_snapshots (
  id uuid primary key default gen_random_uuid(),
  account_type text not null check (account_type in ('platform','subaccount')),
  user_id uuid references public.users(id) on delete cascade,
  provider_wallet_id text,
  available_balance numeric(14,2) not null,
  courier_liability numeric(14,2) not null default 0,
  pending_withdrawals numeric(14,2) not null default 0,
  reconciliation_difference numeric(14,2),
  captured_at timestamptz not null default now()
);
alter table public.provider_balance_snapshots enable row level security;
revoke all on public.provider_balance_snapshots from public, anon, authenticated;
grant select, insert on public.provider_balance_snapshots to service_role;
create index if not exists provider_balance_snapshots_account_idx
  on public.provider_balance_snapshots(account_type, user_id, captured_at desc);

-- Parametros por km. A taxa minima e somente um piso de seguranca; a tarifa
-- principal e distancia * valor/km.
alter table public.platform_settings
  add column if not exists delivery_price_per_km numeric(10,2) not null default 1.50 check (delivery_price_per_km >= 0),
  add column if not exists delivery_minimum_fee numeric(10,2) not null default 3.99 check (delivery_minimum_fee >= 0),
  add column if not exists delivery_route_factor numeric(6,3) not null default 1.30 check (delivery_route_factor between 1 and 3),
  add column if not exists delivery_fallback_km numeric(8,2) not null default 3 check (delivery_fallback_km > 0),
  add column if not exists delivery_rounding_increment numeric(6,2) not null default 0.50 check (delivery_rounding_increment > 0);

alter table public.city_operation_settings
  add column if not exists delivery_price_per_km numeric(10,2) check (delivery_price_per_km is null or delivery_price_per_km >= 0),
  add column if not exists delivery_minimum_fee numeric(10,2) check (delivery_minimum_fee is null or delivery_minimum_fee >= 0),
  add column if not exists delivery_route_factor numeric(6,3) check (delivery_route_factor is null or delivery_route_factor between 1 and 3),
  add column if not exists delivery_fallback_km numeric(8,2) check (delivery_fallback_km is null or delivery_fallback_km > 0),
  add column if not exists delivery_rounding_increment numeric(6,2) check (delivery_rounding_increment is null or delivery_rounding_increment > 0);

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
  v_company := coalesce(v_alloc.company_split_actual,0);
  v_courier := round(coalesce(v_order.delivery_fee,0),2);
  v_platform := round(v_net-v_company-v_courier,2);
  update public.payment_allocations set platform_net_actual=v_platform,
    reconciliation_difference=round(v_net-v_company-v_courier-v_platform,2),
    status='CONFIRMED', provider_reconciled_at=now(), updated_at=now()
    where order_id=p_order_id;
  insert into public.platform_fees(order_id,valor_plataforma,valor_empresa,valor_entregador)
    values(p_order_id,v_platform,v_company,v_courier) on conflict(order_id) do update set
      valor_plataforma=excluded.valor_plataforma, valor_empresa=excluded.valor_empresa,
      valor_entregador=excluded.valor_entregador;
  -- A loja ja recebeu no Asaas via split: nao duplicar em wallets.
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
  return jsonb_build_object('status','processed','provider_net',v_net,'empresa',v_company,'entregador',v_courier,'plataforma',v_platform);
end $$;
revoke execute on function public.process_order_split(uuid,numeric) from public,anon,authenticated;
grant execute on function public.process_order_split(uuid,numeric) to service_role;

alter table public.withdrawals add column if not exists refund_processed_at timestamptz;
create or replace function public.refund_withdrawal_once(p_withdrawal_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare v record;
begin
  select w.*,u.user_type into v from public.withdrawals w join public.users u on u.id=w.user_id
    where w.id=p_withdrawal_id for update of w;
  if not found or v.refund_processed_at is not null then return false; end if;
  -- Empresa usa saldo real da subconta; uma transferencia recusada nunca saiu
  -- desse saldo e portanto nao deve criar credito em wallet local.
  if v.user_type <> 'company' and v.wallet_id is not null then
    perform public.increment_wallet_balance(v.wallet_id,v.amount);
    insert into public.wallet_transactions(wallet_id,type,amount,description,status)
      values(v.wallet_id,'credit',v.amount,'Estorno saque #'||left(v.id::text,8),'completed');
  end if;
  update public.withdrawals set refund_processed_at=now(),updated_at=now() where id=v.id;
  return true;
end $$;
revoke execute on function public.refund_withdrawal_once(uuid) from public,anon,authenticated;
grant execute on function public.refund_withdrawal_once(uuid) to service_role;

