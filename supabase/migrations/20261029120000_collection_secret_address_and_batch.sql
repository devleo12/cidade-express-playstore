-- Coleta controlada pela loja: o segredo do QR/cupom NUNCA deve aparecer no painel do entregador.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_street text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_number text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_complement text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_neighborhood text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_postal_code text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_geocode_source text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_geocode_verified_at timestamptz;
ALTER TABLE public.orders ADD CONSTRAINT ce_address_coordinates_valid CHECK (
 (delivery_latitude IS NULL AND delivery_longitude IS NULL) OR
 (delivery_latitude BETWEEN -90 AND 90 AND delivery_longitude BETWEEN -180 AND 180));
CREATE INDEX IF NOT EXISTS ce_orders_courier_route_idx ON public.orders(courier_id, status) WHERE courier_id IS NOT NULL;
-- No opt-in de leitura por QR a credencial fica exclusivamente sob custódia da loja.
CREATE OR REPLACE FUNCTION public.get_order_code(p_order_id uuid,p_kind text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o public.orders%ROWTYPE; v_enabled boolean;
BEGIN
 IF auth.uid() IS NULL OR p_kind NOT IN ('pickup','delivery') THEN RETURN NULL; END IF;
 SELECT * INTO o FROM public.orders WHERE id=p_order_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_kind='pickup' THEN
  SELECT courier_collection_enabled INTO v_enabled FROM public.companies WHERE id=o.company_id;
  IF coalesce(v_enabled,false) THEN
   IF NOT public.owns_company(o.company_id) THEN RETURN NULL; END IF;
  ELSIF o.courier_id IS DISTINCT FROM public.my_courier_id() THEN RETURN NULL;
  END IF;
  IF o.status NOT IN ('on_delivery','picked_up') THEN RETURN NULL; END IF;
  RETURN o.pickup_code;
 END IF;
 IF o.client_id IS DISTINCT FROM auth.uid() THEN RETURN NULL; END IF;
 RETURN o.delivery_code;
END $$;
REVOKE ALL ON FUNCTION public.get_order_code(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_order_code(uuid,text) TO authenticated;
-- Liberação explícita da rota após a coleta: atualiza somente pedidos realmente coletados deste entregador.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS route_started_at timestamptz;
CREATE OR REPLACE FUNCTION public.ce_start_collected_route(p_order_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c uuid; expected int; valid int;
BEGIN
 c:=public.my_courier_id();
 IF auth.uid() IS NULL OR c IS NULL THEN RETURN jsonb_build_object('success',false,'message','Entregador não autenticado.'); END IF;
 expected:=coalesce(array_length(p_order_ids,1),0);
 IF expected=0 OR expected>20 OR (SELECT count(DISTINCT x) FROM unnest(p_order_ids) x)<>expected THEN
  RETURN jsonb_build_object('success',false,'message','Selecione de 1 a 20 entregas distintas.'); END IF;
 SELECT count(*) INTO valid FROM public.orders o JOIN public.deliveries d ON d.order_id=o.id
 WHERE o.id=ANY(p_order_ids) AND o.courier_id=c AND d.courier_id=c
 AND o.status='picked_up' AND d.pickup_code_verified=true AND o.delivery_latitude IS NOT NULL AND o.delivery_longitude IS NOT NULL;
 IF valid<>expected THEN RETURN jsonb_build_object('success',false,'message','Há pedidos sem coleta validada ou endereço localizado.'); END IF;
 UPDATE public.orders SET route_started_at=coalesce(route_started_at,now()) WHERE id=ANY(p_order_ids) AND courier_id=c AND status='picked_up';
 RETURN jsonb_build_object('success',true,'message','Saída para entrega registrada.','orders',expected);
END $$;
REVOKE ALL ON FUNCTION public.ce_start_collected_route(uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_start_collected_route(uuid[]) TO authenticated;
