-- Opt-in only: existing establishments keep the legacy collection process.
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS courier_collection_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS collected_by uuid REFERENCES public.couriers(id);
ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS collection_method text CHECK (collection_method IN ('manual','qr','barcode'));
CREATE INDEX IF NOT EXISTS ce_deliveries_courier_collection_pending_idx ON public.deliveries(courier_id, order_id) WHERE pickup_code_verified = false;
CREATE TABLE IF NOT EXISTS public.ce_collection_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE CASCADE,
  courier_id uuid NOT NULL REFERENCES public.couriers(id),
  method text NOT NULL CHECK (method IN ('manual','qr','barcode')),
  collected_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id)
);
ALTER TABLE public.ce_collection_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ce_collection_audit FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS ce_collection_audit_courier_time ON public.ce_collection_audit(courier_id, collected_at DESC);

-- Returns operational JSON rather than throwing for expected validation failures.
CREATE OR REPLACE FUNCTION public.ce_collect_delivery(p_order_id uuid, p_code text, p_method text DEFAULT 'manual')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 v_order public.orders%ROWTYPE;
 v_delivery public.deliveries%ROWTYPE;
 v_courier uuid;
 v_enabled boolean;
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
 SELECT courier_collection_enabled INTO v_enabled FROM public.companies WHERE id=v_order.company_id;
 IF NOT coalesce(v_enabled,false) THEN
   RETURN jsonb_build_object('success',false,'status','disabled','message','Esta loja utiliza a confirmação de coleta tradicional.');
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
 IF v_code = '' OR upper(coalesce(v_delivery.pickup_code,'')) <> v_code THEN
   RETURN jsonb_build_object('success',false,'status','invalid_code','message','Código de coleta inválido.');
 END IF;
 UPDATE public.deliveries SET pickup_code_verified=true,pickup_time=now(),status='picked_up',
  collected_by=v_courier,collection_method=p_method WHERE id=v_delivery.id;
 UPDATE public.orders SET status='picked_up' WHERE id=p_order_id;
 INSERT INTO public.ce_collection_audit(order_id,delivery_id,courier_id,method)
   VALUES(p_order_id,v_delivery.id,v_courier,p_method) ON CONFLICT(order_id) DO NOTHING;
 INSERT INTO public.notifications(user_id,title,message,type,data)
   VALUES(v_order.client_id,'Pedido coletado','O entregador retirou seu pedido e está a caminho.',
    'delivery_picked_up',jsonb_build_object('orderId',p_order_id));
 RETURN jsonb_build_object('success',true,'status','collected','message','Pedido coletado com sucesso.',
  'pedido_id',p_order_id,'entrega_id',v_delivery.id,'entregador_id',v_courier,
  'collected_at',now());
END;
$$;
REVOKE ALL ON FUNCTION public.ce_collect_delivery(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ce_collect_delivery(uuid,text,text) TO authenticated;
