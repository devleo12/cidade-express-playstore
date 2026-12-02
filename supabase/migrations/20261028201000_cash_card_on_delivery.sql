-- Pagamento presencial: registro de recebimento externo e conciliação manual.
-- A plataforma não recebeu fundos via ASAAS; não criar split, carteira ou saque.
CREATE TABLE IF NOT EXISTS public.ce_offline_payments (
 order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
 company_id uuid NOT NULL REFERENCES public.companies(id),
 method text NOT NULL CHECK(method IN ('card_on_delivery','cash_on_delivery')),
 amount numeric(14,2) NOT NULL CHECK(amount >= 0),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','received','reconciled','disputed')),
 received_by_courier_id uuid REFERENCES public.couriers(id),
 received_at timestamptz,
 reconciled_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ce_offline_payments_company_status_idx ON public.ce_offline_payments(company_id,status);
CREATE INDEX IF NOT EXISTS ce_offline_payments_courier_status_idx ON public.ce_offline_payments(received_by_courier_id,status) WHERE received_by_courier_id IS NOT NULL;
ALTER TABLE public.ce_offline_payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ce_offline_payment_read ON public.ce_offline_payments;
CREATE POLICY ce_offline_payment_read ON public.ce_offline_payments FOR SELECT TO authenticated USING (
 EXISTS (SELECT 1 FROM public.orders o WHERE o.id=order_id AND (o.client_id=(SELECT auth.uid()) OR public.owns_company(o.company_id)
 OR EXISTS(SELECT 1 FROM public.couriers c WHERE c.id=o.courier_id AND c.user_id=(SELECT auth.uid()))))
);
REVOKE ALL ON public.ce_offline_payments FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.ce_offline_payments TO authenticated;
-- Somente o cliente do pedido pode solicitar o modo presencial; nenhuma cobrança ASAAS é criada.
CREATE OR REPLACE FUNCTION public.ce_enable_pay_on_delivery(p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order public.orders%ROWTYPE;
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Autenticação necessária'; END IF;
 SELECT * INTO v_order FROM public.orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND OR v_order.client_id IS DISTINCT FROM (SELECT auth.uid()) THEN RAISE EXCEPTION 'Pedido não encontrado'; END IF;
 IF v_order.fulfillment_type <> 'delivery' OR v_order.payment_method NOT IN ('card_on_delivery','cash_on_delivery') THEN
  RAISE EXCEPTION 'Pagamento presencial indisponível para este pedido'; END IF;
 IF v_order.status NOT IN ('pending','paid') OR v_order.payment_status <> 'pending' THEN
  RAISE EXCEPTION 'Pedido não está aguardando pagamento presencial'; END IF;
 -- Se o método já foi habilitado, repetição segura.
 INSERT INTO public.ce_offline_payments(order_id,company_id,method,amount)
 VALUES(v_order.id,v_order.company_id,v_order.payment_method,v_order.total_price)
 ON CONFLICT(order_id) DO NOTHING;
 UPDATE public.orders SET status='paid' WHERE id=v_order.id AND status='pending';
 RETURN jsonb_build_object('success',true,'status','awaiting_payment_on_delivery','order_id',p_order_id);
END; $$;
REVOKE ALL ON FUNCTION public.ce_enable_pay_on_delivery(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_enable_pay_on_delivery(uuid) TO authenticated;

-- O fluxo antigo de aceite só aceitava pagamento prévio.
CREATE OR REPLACE FUNCTION public.claim_delivery(p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_courier public.couriers%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_active integer;
  v_limit integer;
  v_pickup text;
  v_delivery text;
  v_owner uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Nao autenticado'; END IF;
  SELECT * INTO v_courier FROM public.couriers WHERE user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND OR v_courier.approval_status <> 'aprovado' THEN
    RAISE EXCEPTION 'Cadastro de entregador nao aprovado';
  END IF;
  IF v_courier.availability_status NOT IN ('online','busy') THEN
    RAISE EXCEPTION 'Entregador precisa estar online';
  END IF;
  SELECT count(*) INTO v_active FROM public.orders
    WHERE courier_id = v_courier.id AND status IN ('on_delivery','picked_up');
  v_limit := greatest(1, coalesce(v_courier.active_delivery_limit, 3));
  IF v_active >= v_limit THEN RAISE EXCEPTION 'Limite de entregas simultaneas atingido'; END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.status <> 'waiting_courier' OR v_order.courier_id IS NOT NULL THEN
    RAISE EXCEPTION 'Entrega nao disponivel ou ja aceita';
  END IF;
  IF (v_order.payment_status <> 'paid' AND NOT (v_order.payment_status = 'pending' AND v_order.payment_method IN ('card_on_delivery','cash_on_delivery'))) OR v_order.fulfillment_type = 'service' THEN
    RAISE EXCEPTION 'Pedido nao elegivel para entrega';
  END IF;
  v_pickup := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  v_delivery := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');

  UPDATE public.orders SET courier_id = v_courier.id, status = 'on_delivery',
    pickup_code = v_pickup, delivery_code = v_delivery,
    delivery_due_at = now() + make_interval(mins => coalesce(v_order.estimated_delivery_minutes, 45))
    WHERE id = p_order_id;
  INSERT INTO public.deliveries(order_id,courier_id,status,valor_entrega,pickup_code,delivery_code)
    VALUES(p_order_id,v_courier.id,'assigned',v_order.delivery_fee,v_pickup,v_delivery);
  UPDATE public.couriers SET availability_status = CASE WHEN v_active + 1 >= v_limit THEN 'busy' ELSE 'online' END,
    is_online = true WHERE id = v_courier.id;
  SELECT owner_id INTO v_owner FROM public.companies WHERE id = v_order.company_id;
  IF v_owner IS NOT NULL THEN
    INSERT INTO public.notifications(user_id,title,message,type,data)
      VALUES(v_owner,'Entregador aceitou o pedido','Aguarde o entregador para conferir o codigo de coleta.',
        'courier_coming',jsonb_build_object('orderId',p_order_id));
  END IF;
  INSERT INTO public.notifications(user_id,title,message,type,data)
    VALUES(v_order.client_id,'Entregador aceitou o pedido','Aguarde a coleta na loja para acompanhar a entrega.',
      'delivery_accepted',jsonb_build_object('orderId',p_order_id));
  RETURN jsonb_build_object('orderId',p_order_id,'pickupCode',v_pickup);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_delivery(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.claim_delivery(uuid) TO authenticated;

-- Confirmação na entrega é atômica com status financeiro; não creditar saldo ASAAS.
CREATE OR REPLACE FUNCTION public.confirm_delivery(p_order_id uuid, p_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_order public.orders%ROWTYPE;
DECLARE v_delivery public.deliveries%ROWTYPE;
DECLARE v_courier public.couriers%ROWTYPE;
DECLARE v_owner uuid;
DECLARE v_remaining integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Nao autenticado'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.courier_id IS DISTINCT FROM public.my_courier_id() THEN
    RAISE EXCEPTION 'Entrega nao atribuida a este entregador';
  END IF;
  IF v_order.status <> 'picked_up' THEN
    RAISE EXCEPTION 'A loja precisa confirmar a coleta antes da entrega';
  END IF;
  SELECT * INTO v_delivery FROM public.deliveries WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(v_delivery.pickup_code_verified,false)
    OR coalesce(v_delivery.delivery_code_verified,false) THEN
    RAISE EXCEPTION 'Entrega nao esta pronta para conclusao';
  END IF;
  IF v_order.delivery_code IS NULL OR v_order.delivery_code <> btrim(p_code) THEN
    INSERT INTO public.fraud_events(user_id,event_type,description,score_delta,metadata)
      VALUES(auth.uid(),'code_verification','Codigo de entrega incorreto',2,
        jsonb_build_object('order_id',p_order_id,'kind','delivery','ok',false));
    RETURN false;
  END IF;
  SELECT * INTO v_courier FROM public.couriers WHERE id = v_order.courier_id FOR UPDATE;
  UPDATE public.deliveries SET delivery_code_verified = true, status = 'delivered',
    delivered_time = now() WHERE id = v_delivery.id;
  UPDATE public.orders SET status = 'delivered' WHERE id = p_order_id;
  SELECT count(*) INTO v_remaining FROM public.orders
    WHERE courier_id = v_courier.id AND status IN ('on_delivery','picked_up');
  UPDATE public.couriers SET availability_status = CASE WHEN v_remaining >=
    greatest(1,coalesce(v_courier.active_delivery_limit,3)) THEN 'busy' ELSE 'online' END
    WHERE id = v_courier.id;
  IF v_order.payment_method IN ('card_on_delivery','cash_on_delivery') THEN
    -- O código do cliente comprova a entrega. A plataforma registra o recebimento
    -- externo, mas NÃO inventa saldo ASAAS nem executa o split de recursos inexistentes.
    UPDATE public.orders SET payment_status='paid' WHERE id=p_order_id AND payment_status='pending';
    UPDATE public.ce_offline_payments SET status='received', received_at=now(), received_by_courier_id=v_order.courier_id,
      updated_at=now() WHERE order_id=p_order_id AND status='pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'Registro de pagamento presencial ausente'; END IF;
  ELSE
    PERFORM public.credit_courier_for_order(p_order_id);
  END IF;
  SELECT owner_id INTO v_owner FROM public.companies WHERE id = v_order.company_id;
  INSERT INTO public.notifications(user_id,title,message,type,data)
    VALUES(v_order.client_id,'Pedido entregue','Sua entrega foi confirmada com o codigo de recebimento.',
      'order_delivered',jsonb_build_object('orderId',p_order_id));
  IF v_owner IS NOT NULL THEN
    INSERT INTO public.notifications(user_id,title,message,type,data)
      VALUES(v_owner,'Entrega concluida','O pedido foi entregue ao cliente.',
        'delivery_completed',jsonb_build_object('orderId',p_order_id));
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_delivery(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.confirm_delivery(uuid,text) TO authenticated;

-- Nunca solicitar transferência ASAAS para valores recebidos fora da plataforma.
create or replace function private.request_courier_payout(p_order_id uuid, p_environment public.provider_environment)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_order public.orders; v_delivery public.deliveries; v_payout_id uuid; v_amount numeric(14,2);
begin
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.status<>'delivered' or v_order.payment_status<>'paid' or v_order.payment_method in ('card_on_delivery','cash_on_delivery') then
    raise exception 'ORDER_NOT_ELIGIBLE_FOR_PAYOUT';
  end if;
  select * into v_delivery from public.deliveries where order_id=p_order_id for update;
  if not found or v_delivery.status<>'delivered' or v_delivery.courier_id is null
     or v_delivery.courier_id is distinct from v_order.courier_id then
    raise exception 'DELIVERY_NOT_ELIGIBLE_FOR_PAYOUT';
  end if;
  if not exists(select 1 from public.financial_accounts a where a.courier_id=v_delivery.courier_id
    and a.environment=p_environment and a.account_status='APPROVED' and a.recipient_id is not null) then
    raise exception 'COURIER_FINANCIAL_ACCOUNT_NOT_APPROVED';
  end if;
  v_amount:=round(coalesce(v_delivery.valor_entrega,v_order.delivery_fee)::numeric,2);
  if v_amount<=0 then raise exception 'INVALID_PAYOUT_AMOUNT'; end if;
  insert into public.courier_payouts(order_id,delivery_id,courier_id,amount,environment,external_reference)
  values(v_order.id,v_delivery.id,v_delivery.courier_id,v_amount,p_environment,
    'courier-payout:'||v_delivery.id||':DELIVERY_FEE:'||p_environment)
  on conflict(delivery_id,payout_type,environment) do update set updated_at=now()
  returning id into v_payout_id;
  insert into public.financial_outbox(aggregate_type,aggregate_id,operation,idempotency_key,payload)
  values('courier_payout',v_payout_id,'CREATE_TRANSFER','courier-payout:'||v_payout_id,
    jsonb_build_object('payoutId',v_payout_id)) on conflict(idempotency_key) do nothing;
  return v_payout_id;
end $$;

REVOKE ALL ON FUNCTION private.request_courier_payout(uuid,public.provider_environment) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.request_courier_payout(uuid,public.provider_environment) TO service_role;
