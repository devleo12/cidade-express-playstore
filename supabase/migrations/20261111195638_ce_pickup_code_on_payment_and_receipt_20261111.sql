-- QR de coleta nasce quando o pedido online fica pago, nunca é trocado na atribuição.
CREATE OR REPLACE FUNCTION public.ce_initialize_order_pickup_code()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.fulfillment_type='delivery' AND NEW.payment_status='paid'
    AND NEW.status IN ('paid','accepted_by_store','preparing','ready','waiting_courier','on_delivery')
    AND NEW.pickup_code IS NULL THEN
    NEW.pickup_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text,6,'0');
 END IF;
 RETURN NEW;
END;$$;
DROP TRIGGER IF EXISTS ce_initialize_order_pickup_code_trigger ON public.orders;
CREATE TRIGGER ce_initialize_order_pickup_code_trigger
BEFORE INSERT OR UPDATE OF status,payment_status ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.ce_initialize_order_pickup_code();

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
  v_pickup := coalesce(v_order.pickup_code, lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0'));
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
CREATE OR REPLACE FUNCTION public.ce_receipt_pickup_code(p_order_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order public.orders%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Autenticação necessária' USING errcode='42501'; END IF;
 SELECT * INTO v_order FROM public.orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND OR NOT (public.owns_company(v_order.company_id) OR public.is_admin()) THEN
   RAISE EXCEPTION 'Pedido não encontrado ou acesso negado' USING errcode='42501';
 END IF;
 IF v_order.fulfillment_type IS DISTINCT FROM 'delivery'
   OR v_order.payment_status IS DISTINCT FROM 'paid'
   OR v_order.status NOT IN ('paid','accepted_by_store','preparing','ready','waiting_courier','on_delivery','picked_up','delivered')
 THEN RETURN NULL; END IF;
 IF v_order.pickup_code IS NULL AND v_order.status NOT IN ('picked_up','delivered') THEN
   UPDATE public.orders SET pickup_code=lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text,6,'0')
   WHERE id=p_order_id AND pickup_code IS NULL RETURNING * INTO v_order;
 END IF;
 RETURN v_order.pickup_code;
END;$$;
REVOKE ALL ON FUNCTION public.ce_receipt_pickup_code(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_receipt_pickup_code(uuid) TO authenticated;
