-- O aceite e a coleta precisam ser atomicos e executados no servidor.
-- orders.courier_id era FK para users(id), mas todo o fluxo e as RLS usam couriers(id).
-- Antes desta alteracao, conferir que nao ha pedidos com courier_id legado.
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_courier_id_fkey;
ALTER TABLE public.orders ADD CONSTRAINT orders_courier_id_fkey
  FOREIGN KEY (courier_id) REFERENCES public.couriers(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS deliveries_one_per_order
  ON public.deliveries(order_id) WHERE order_id IS NOT NULL;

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
  IF v_order.payment_status <> 'paid' OR v_order.fulfillment_type = 'service' THEN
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
REVOKE ALL ON FUNCTION public.claim_delivery(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_delivery(uuid) TO authenticated;

-- O entregador mostra o codigo de coleta; somente o cliente ve o codigo de entrega.
CREATE OR REPLACE FUNCTION public.get_order_code(p_order_id uuid, p_kind text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_order public.orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR p_kind NOT IN ('pickup','delivery') THEN RETURN NULL; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_kind = 'pickup' THEN
    IF v_order.courier_id IS DISTINCT FROM public.my_courier_id() THEN RETURN NULL; END IF;
    IF v_order.status NOT IN ('on_delivery','picked_up') THEN RETURN NULL; END IF;
    RETURN v_order.pickup_code;
  END IF;
  IF v_order.client_id <> auth.uid() THEN RETURN NULL; END IF;
  RETURN v_order.delivery_code;
END;
$$;
REVOKE ALL ON FUNCTION public.get_order_code(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_order_code(uuid,text) TO authenticated;

-- A comparacao anterior com NULL permitia contornar a verificacao do
-- entregador em verify_order_code. Usar comparacao null-safe.
CREATE OR REPLACE FUNCTION public.verify_order_code(p_order_id uuid, p_code text, p_kind text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_order public.orders%ROWTYPE;
DECLARE v_expected text;
BEGIN
  IF auth.uid() IS NULL OR p_kind NOT IN ('pickup','delivery') THEN RETURN false; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_kind = 'pickup' THEN
    IF NOT public.owns_company(v_order.company_id) THEN RETURN false; END IF;
    v_expected := v_order.pickup_code;
  ELSE
    IF v_order.courier_id IS DISTINCT FROM public.my_courier_id() THEN RETURN false; END IF;
    v_expected := v_order.delivery_code;
  END IF;
  IF v_expected IS NULL THEN RETURN false; END IF;
  INSERT INTO public.fraud_events(user_id,event_type,description,score_delta,metadata)
    VALUES(auth.uid(),'code_verification','Verificacao de codigo',
      CASE WHEN v_expected = btrim(p_code) THEN 0 ELSE 2 END,
      jsonb_build_object('order_id',p_order_id,'kind',p_kind,'ok',v_expected = btrim(p_code)));
  RETURN v_expected = btrim(p_code);
END;
$$;
REVOKE ALL ON FUNCTION public.verify_order_code(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_order_code(uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_pickup(p_order_id uuid, p_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_order public.orders%ROWTYPE;
DECLARE v_delivery public.deliveries%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Nao autenticado'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT public.owns_company(v_order.company_id) THEN
    RAISE EXCEPTION 'Apenas a loja pode confirmar a coleta';
  END IF;
  IF v_order.status <> 'on_delivery' OR v_order.courier_id IS NULL THEN
    RAISE EXCEPTION 'Aguardando entregador ou coleta ja confirmada';
  END IF;
  SELECT * INTO v_delivery FROM public.deliveries WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND OR coalesce(v_delivery.pickup_code_verified,false) THEN
    RAISE EXCEPTION 'Codigo de coleta nao encontrado ou ja utilizado';
  END IF;
  IF v_order.pickup_code IS NULL OR v_order.pickup_code <> btrim(p_code) THEN
    INSERT INTO public.fraud_events(user_id,event_type,description,score_delta,metadata)
      VALUES(auth.uid(),'code_verification','Codigo de coleta incorreto',2,
        jsonb_build_object('order_id',p_order_id,'kind','pickup','ok',false));
    RETURN false;
  END IF;
  UPDATE public.deliveries SET pickup_code_verified = true, pickup_time = now(), status = 'picked_up'
    WHERE id = v_delivery.id;
  UPDATE public.orders SET status = 'picked_up' WHERE id = p_order_id;
  INSERT INTO public.notifications(user_id,title,message,type,data)
    VALUES(v_order.client_id,'Pedido coletado','O entregador retirou seu pedido e esta a caminho.',
      'delivery_picked_up',jsonb_build_object('orderId',p_order_id));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_pickup(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_pickup(uuid,text) TO authenticated;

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
  PERFORM public.credit_courier_for_order(p_order_id);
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
REVOKE ALL ON FUNCTION public.confirm_delivery(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_delivery(uuid,text) TO authenticated;

-- Impede que uma atualizacao direta de orders salte os codigos de coleta/entrega.
CREATE OR REPLACE FUNCTION private.guard_delivery_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.fulfillment_type = 'service' THEN
    RETURN NEW;
  END IF;
  IF NEW.status = 'picked_up' AND NOT EXISTS (
    SELECT 1 FROM public.deliveries WHERE order_id = NEW.id AND pickup_code_verified = true
  ) THEN RAISE EXCEPTION 'Coleta precisa ser confirmada pela loja'; END IF;
  IF NEW.status = 'delivered' AND NOT EXISTS (
    SELECT 1 FROM public.deliveries WHERE order_id = NEW.id
      AND pickup_code_verified = true AND delivery_code_verified = true
  ) THEN RAISE EXCEPTION 'Entrega precisa ser confirmada com o codigo do cliente'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_delivery_status ON public.orders;
CREATE TRIGGER guard_delivery_status BEFORE UPDATE OF status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.guard_delivery_status();

