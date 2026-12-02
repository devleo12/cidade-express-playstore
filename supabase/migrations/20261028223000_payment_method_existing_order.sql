-- Allow an authenticated client to select offline payment for an existing unpaid delivery.
-- Never convert an order with an existing ASAAS payment/charge; manual reconciliation first.
CREATE OR REPLACE FUNCTION public.ce_select_pay_on_delivery(
 p_order_id uuid, p_method text, p_change_for numeric DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_order public.orders%ROWTYPE;
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Autenticação necessária'; END IF;
 IF p_method IS NULL OR p_method NOT IN ('cash_on_delivery','card_on_delivery') THEN
   RAISE EXCEPTION 'Forma de pagamento inválida'; END IF;
 SELECT * INTO v_order FROM public.orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND OR v_order.client_id IS DISTINCT FROM (SELECT auth.uid()) THEN
   RAISE EXCEPTION 'Pedido não encontrado'; END IF;
 IF v_order.status <> 'pending' OR v_order.payment_status <> 'pending' OR v_order.fulfillment_type <> 'delivery' THEN
   RAISE EXCEPTION 'Pedido não permite alterar forma de pagamento'; END IF;
 IF EXISTS (SELECT 1 FROM public.payments WHERE order_id=p_order_id) THEN
   RAISE EXCEPTION 'Este pedido já possui cobrança online. Não é possível alterar o método sem cancelar e conciliar a cobrança.'; END IF;
 IF p_change_for IS NOT NULL AND (p_method <> 'cash_on_delivery' OR p_change_for < v_order.total_price OR p_change_for > 1000000) THEN
   RAISE EXCEPTION 'Valor para troco inválido'; END IF;
 UPDATE public.orders SET payment_method=p_method, status='paid', updated_at=now() WHERE id=p_order_id;
 INSERT INTO public.ce_offline_payments(order_id, company_id,method,amount,change_for)
 VALUES(p_order_id,v_order.company_id,p_method,v_order.total_price,p_change_for)
 ON CONFLICT (order_id) DO UPDATE SET method=EXCLUDED.method,change_for=EXCLUDED.change_for,updated_at=now()
 WHERE public.ce_offline_payments.status='pending';
 RETURN jsonb_build_object('success',true,'status','awaiting_payment_on_delivery','order_id',p_order_id,'payment_method',p_method);
END $$;
REVOKE ALL ON FUNCTION public.ce_select_pay_on_delivery(uuid,text,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_select_pay_on_delivery(uuid,text,numeric) TO authenticated;
