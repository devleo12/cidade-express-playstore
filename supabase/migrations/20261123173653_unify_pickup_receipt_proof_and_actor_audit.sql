ALTER TABLE public.ce_collection_audit ADD COLUMN actor_user_id uuid;
CREATE OR REPLACE FUNCTION public.confirm_pickup(p_order_id uuid, p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_order public.orders%ROWTYPE;
DECLARE v_delivery public.deliveries%ROWTYPE;
BEGIN
 IF NOT private.ce_code_attempt('confirm_pickup:'||p_order_id::text) THEN RETURN false; END IF;
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Nao autenticado'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT public.owns_company(v_order.company_id) THEN
    RAISE EXCEPTION 'Apenas a loja pode confirmar a coleta';
  END IF;
  IF v_order.status <> 'on_delivery' OR v_order.courier_id IS NULL THEN
    RAISE EXCEPTION 'Aguardando entregador ou coleta ja confirmada';
  END IF;
  SELECT * INTO v_delivery FROM public.deliveries WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_delivery.courier_id IS DISTINCT FROM v_order.courier_id OR coalesce(v_delivery.pickup_code_verified,false) THEN
    RAISE EXCEPTION 'Codigo de coleta nao encontrado ou ja utilizado';
  END IF;
  IF p_code IS NULL OR (v_order.pickup_code IS DISTINCT FROM btrim(p_code) AND NOT EXISTS(
    SELECT 1 FROM private.ce_collection_receipts WHERE order_id=p_order_id AND code=btrim(p_code))) THEN
    INSERT INTO public.fraud_events(user_id,event_type,description,score_delta,metadata)
      VALUES(auth.uid(),'code_verification','Codigo de coleta incorreto',2,
        jsonb_build_object('order_id',p_order_id,'kind','pickup','ok',false));
    RETURN false;
  END IF;
  UPDATE public.deliveries SET pickup_code_verified = true, pickup_time = now(), status = 'picked_up', collected_by=v_order.courier_id, collection_method='manual'
    WHERE id = v_delivery.id;
  UPDATE public.orders SET status = 'picked_up' WHERE id = p_order_id;
  INSERT INTO public.ce_collection_audit(order_id,delivery_id,courier_id,method,actor_user_id)
    VALUES(p_order_id,v_delivery.id,v_order.courier_id,'manual',auth.uid()) ON CONFLICT(order_id) DO NOTHING;
  INSERT INTO public.notifications(user_id,title,message,type,data)
    VALUES(v_order.client_id,'Pedido coletado','O entregador retirou seu pedido e esta a caminho.',
      'delivery_picked_up',jsonb_build_object('orderId',p_order_id));
  RETURN true;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.ce_collect_delivery(p_order_id uuid, p_code text, p_method text DEFAULT 'manual'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_order public.orders%ROWTYPE;
 v_delivery public.deliveries%ROWTYPE;
 v_courier uuid;
 v_code text;
BEGIN
 v_courier := public.my_courier_id();
 IF auth.uid() IS NULL OR v_courier IS NULL THEN
   RETURN jsonb_build_object('success',false,'status','unauthorized','message','Entregador não autenticado.');
 END IF;
 IF p_method NOT IN ('manual','qr','barcode') OR p_method IS NULL THEN
   RETURN jsonb_build_object('success',false,'status','invalid_method','message','Método de coleta inválido.');
 END IF;
 SELECT * INTO v_order FROM public.orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'status','not_found','message','Pedido não encontrado.'); END IF;
 IF v_order.courier_id IS DISTINCT FROM v_courier THEN
   RETURN jsonb_build_object('success',false,'status','not_assigned','message','Entrega atribuída a outro entregador.');
 END IF;
 IF v_order.fulfillment_type IS DISTINCT FROM 'delivery' THEN
   RETURN jsonb_build_object('success',false,'status','not_delivery','message','Este pedido não é uma entrega.');
 END IF;
 SELECT * INTO v_delivery FROM public.deliveries WHERE order_id=p_order_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'status','delivery_missing','message','Entrega não localizada.'); END IF;
 IF v_delivery.courier_id IS DISTINCT FROM v_courier THEN
   RETURN jsonb_build_object('success',false,'status','not_assigned','message','Entrega atribuída a outro entregador.');
 END IF;
 IF v_delivery.pickup_code_verified OR v_order.status = 'picked_up' THEN
   RETURN jsonb_build_object('success',false,'status','already_collected','message','Este pedido já foi coletado.', 'pedido_id',p_order_id,'entrega_id',v_delivery.id);
 END IF;
 IF v_order.status IN ('cancelled','delivered','refunded') THEN
   RETURN jsonb_build_object('success',false,'status','unavailable','message','Pedido cancelado ou finalizado.');
 END IF;
 IF v_order.status <> 'on_delivery' OR v_delivery.status <> 'assigned' THEN
   RETURN jsonb_build_object('success',false,'status','not_ready','message','Este pedido ainda não está pronto para coleta.');
 END IF;
 v_code := upper(regexp_replace(coalesce(p_code,''),'[^a-zA-Z0-9]','','g'));
 IF NOT private.ce_code_attempt('pickup:'||p_order_id::text) THEN
 RETURN jsonb_build_object('success',false,'status','rate_limited','message','Muitas tentativas. Aguarde 15 minutos.'); END IF;
 SELECT code INTO v_code FROM private.ce_collection_receipts WHERE order_id=p_order_id;
 IF p_code IS NULL OR p_code !~ '^[0-9]{6}$' OR v_code IS NULL OR v_code IS DISTINCT FROM btrim(p_code) THEN
 RETURN jsonb_build_object('success',false,'status','invalid_code','message','Informe o código seguro impresso pela loja.');
 END IF;
 UPDATE public.deliveries SET pickup_code_verified=true,pickup_time=now(),status='picked_up',
  collected_by=v_courier,collection_method=p_method WHERE id=v_delivery.id;
 UPDATE public.orders SET status='picked_up' WHERE id=p_order_id;
 INSERT INTO public.ce_collection_audit(order_id,delivery_id,courier_id,method,actor_user_id)
   VALUES(p_order_id,v_delivery.id,v_courier,p_method,auth.uid()) ON CONFLICT(order_id) DO NOTHING;
 INSERT INTO public.notifications(user_id,title,message,type,data)
   VALUES(v_order.client_id,'Pedido coletado','O entregador retirou seu pedido e está a caminho.',
    'delivery_picked_up',jsonb_build_object('orderId',p_order_id));
 RETURN jsonb_build_object('success',true,'status','collected','message','Pedido coletado com sucesso.',
  'pedido_id',p_order_id,'entrega_id',v_delivery.id,'entregador_id',v_courier,
  'collected_at',now());
END;
$function$
;
