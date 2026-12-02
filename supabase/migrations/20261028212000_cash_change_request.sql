-- Valor entregue em dinheiro informado no checkout; nulo = troco não solicitado.
ALTER TABLE public.ce_offline_payments ADD COLUMN IF NOT EXISTS change_for numeric(14,2);
ALTER TABLE public.ce_offline_payments DROP CONSTRAINT IF EXISTS ce_offline_change_value_valid;
ALTER TABLE public.ce_offline_payments ADD CONSTRAINT ce_offline_change_value_valid
 CHECK (change_for IS NULL OR (method='cash_on_delivery' AND change_for>=amount AND change_for<=1000000));
CREATE OR REPLACE FUNCTION public.ce_enable_pay_on_delivery(p_order_id uuid, p_change_for numeric DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order public.orders%ROWTYPE;
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Autenticação necessária'; END IF;
 SELECT * INTO v_order FROM public.orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND OR v_order.client_id IS DISTINCT FROM (SELECT auth.uid()) THEN RAISE EXCEPTION 'Pedido não encontrado'; END IF;
 IF v_order.fulfillment_type <> 'delivery' OR v_order.payment_method NOT IN ('card_on_delivery','cash_on_delivery') THEN
  RAISE EXCEPTION 'Pagamento presencial indisponível para este pedido'; END IF;
 IF p_change_for IS NOT NULL AND (v_order.payment_method <> 'cash_on_delivery' OR p_change_for < v_order.total_price OR p_change_for > 1000000) THEN
  RAISE EXCEPTION 'Valor de troco inválido'; END IF;
 IF v_order.status NOT IN ('pending','paid') OR v_order.payment_status <> 'pending' THEN
  RAISE EXCEPTION 'Pedido não está aguardando pagamento presencial'; END IF;
 -- Se o método já foi habilitado, repetição segura.
 INSERT INTO public.ce_offline_payments(order_id,company_id,method,amount,change_for)
 VALUES(v_order.id,v_order.company_id,v_order.payment_method,v_order.total_price,p_change_for)
 ON CONFLICT(order_id) DO UPDATE SET change_for=excluded.change_for WHERE public.ce_offline_payments.status='pending';
 UPDATE public.orders SET status='paid' WHERE id=v_order.id AND status='pending';
 RETURN jsonb_build_object('success',true,'status','awaiting_payment_on_delivery','order_id',p_order_id);
END; $$;
REVOKE ALL ON FUNCTION public.ce_enable_pay_on_delivery(uuid,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_enable_pay_on_delivery(uuid,numeric) TO authenticated;


-- Revoga a assinatura antiga para que apenas a API nova possa ser utilizada.
REVOKE ALL ON FUNCTION public.ce_enable_pay_on_delivery(uuid) FROM PUBLIC,anon,authenticated;
