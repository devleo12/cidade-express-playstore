ALTER TABLE public.orders ADD COLUMN customer_code_is_birth_date boolean NOT NULL DEFAULT false;
GRANT SELECT (customer_code_is_birth_date) ON public.orders TO authenticated;

CREATE TABLE private.ce_customer_birth_dates (
  customer_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  birth_date date NOT NULL
);
-- Activate after publishing compatible customer, merchant and courier clients.
CREATE TABLE private.ce_checkout_code_rollout (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO private.ce_checkout_code_rollout DEFAULT VALUES;

CREATE TABLE private.ce_customer_order_codes (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  code text CHECK (code ~ '^[0-9]{4}$'),
  failed_attempts integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz
);

REVOKE ALL ON private.ce_customer_birth_dates, private.ce_checkout_code_rollout, private.ce_customer_order_codes
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.ce_checkout_missing_fields(p_customer uuid)
RETURNS text[] LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN NOT (coalesce(private.ce_is_valid_cpf(p.cpf), false)
                   OR coalesce(private.ce_is_valid_cpf(u.cpf), false)) THEN 'CPF' END,
    CASE WHEN regexp_replace(coalesce(p.postal_code,''), '[^0-9]', '', 'g') !~ '^[0-9]{8}$'
      OR nullif(btrim(p.address),'') IS NULL OR nullif(btrim(p.address_number),'') IS NULL
      OR nullif(btrim(p.neighborhood),'') IS NULL OR nullif(btrim(p.city),'') IS NULL
      OR coalesce(btrim(p.state),'') !~* '^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$'
      THEN 'Endereço completo' END,
    CASE WHEN d.birth_date IS NULL THEN 'Data de nascimento' END
  ], NULL)
  FROM (VALUES (p_customer)) AS c(id)
  LEFT JOIN public.users u ON u.id=c.id
  LEFT JOIN public.profiles p ON p.id=c.id
  LEFT JOIN private.ce_customer_birth_dates d ON d.customer_id=c.id;
$$;

CREATE FUNCTION public.ce_my_checkout_missing_fields()
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Faça login para continuar'; END IF;
  RETURN private.ce_checkout_missing_fields(auth.uid());
END;
$$;

CREATE FUNCTION public.ce_my_birth_date()
RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT birth_date FROM private.ce_customer_birth_dates WHERE customer_id=auth.uid();
$$;

CREATE FUNCTION public.ce_save_my_birth_date(p_birth_date date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Faça login para continuar'; END IF;
  IF p_birth_date IS NULL OR p_birth_date < DATE '1900-01-01'
     OR p_birth_date > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'Informe uma data de nascimento válida';
  END IF;
  INSERT INTO private.ce_customer_birth_dates(customer_id,birth_date) VALUES (auth.uid(),p_birth_date)
  ON CONFLICT (customer_id) DO UPDATE SET birth_date=excluded.birth_date;
END;
$$;

CREATE FUNCTION private.ce_set_customer_order_code()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE missing text[]; birth date;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.customer_code_is_birth_date IS DISTINCT FROM OLD.customer_code_is_birth_date
       OR (OLD.customer_code_is_birth_date AND NEW.client_id IS DISTINCT FROM OLD.client_id) THEN
      RAISE EXCEPTION 'A identificação do cliente e do código é fixada na compra';
    END IF;
    IF OLD.customer_code_is_birth_date AND OLD.fulfillment_type='pickup' AND NEW.status='delivered'
       AND NEW.status IS DISTINCT FROM OLD.status AND NOT EXISTS (
         SELECT 1 FROM private.ce_customer_order_codes WHERE order_id=OLD.id AND verified_at IS NOT NULL
       ) THEN RAISE EXCEPTION 'Valide o código do cliente para concluir a retirada'; END IF;
    RETURN NEW;
  END IF;

  NEW.customer_code_is_birth_date := false;
  IF NOT coalesce((SELECT enabled FROM private.ce_checkout_code_rollout WHERE singleton), false) THEN RETURN NEW; END IF;
  missing := private.ce_checkout_missing_fields(NEW.client_id);
  IF cardinality(missing)>0 THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Complete seu cadastro antes de comprar: ' || array_to_string(missing, ', ');
  END IF;
  IF coalesce(NEW.fulfillment_type,'delivery') IN ('delivery','pickup') THEN
    SELECT birth_date INTO STRICT birth FROM private.ce_customer_birth_dates WHERE customer_id=NEW.client_id;
    NEW.customer_code_is_birth_date := true;
    NEW.pickup_code := NULL;
    NEW.delivery_code := NULL;
    NEW.customer_pickup_code := NULL;
    INSERT INTO private.ce_customer_order_codes(order_id,code) VALUES (NEW.id,to_char(birth,'DDYY'));
  END IF;
  RETURN NEW;
END;
$$;

-- Runs after canonicalize_order_insert, before the legacy pickup-code trigger.
CREATE TRIGGER ce_checkout_customer_code
BEFORE INSERT OR UPDATE OF customer_code_is_birth_date, client_id, status ON public.orders
FOR EACH ROW EXECUTE FUNCTION private.ce_set_customer_order_code();

CREATE FUNCTION private.ce_verify_customer_order_code(p_order_id uuid,p_code text)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE proof private.ce_customer_order_codes%ROWTYPE;
BEGIN
  SELECT * INTO STRICT proof FROM private.ce_customer_order_codes WHERE order_id=p_order_id FOR UPDATE;
  IF proof.verified_at IS NOT NULL THEN RETURN false; END IF;
  IF proof.failed_attempts >= 5 AND proof.window_started_at > now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'Limite de tentativas atingido. Aguarde até 15 minutos.';
  END IF;
  IF proof.code IS DISTINCT FROM btrim(p_code) THEN
    UPDATE private.ce_customer_order_codes
      SET failed_attempts = CASE WHEN proof.window_started_at <= now() - interval '15 minutes' THEN 1 ELSE proof.failed_attempts + 1 END,
          window_started_at = CASE WHEN proof.window_started_at <= now() - interval '15 minutes' THEN now() ELSE proof.window_started_at END
      WHERE order_id=p_order_id;
    RETURN false;
  END IF;
  UPDATE private.ce_customer_order_codes SET code=NULL, verified_at=now() WHERE order_id=p_order_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION private.ce_set_customer_order_code(), private.ce_checkout_missing_fields(uuid),
  private.ce_verify_customer_order_code(uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ce_my_checkout_missing_fields(), public.ce_my_birth_date(),
  public.ce_save_my_birth_date(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ce_my_checkout_missing_fields(), public.ce_my_birth_date(),
  public.ce_save_my_birth_date(date) TO authenticated;


CREATE OR REPLACE FUNCTION public.ce_initialize_order_pickup_code()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
 IF NOT NEW.customer_code_is_birth_date AND NOT NEW.store_delivery AND NEW.fulfillment_type='delivery' AND NEW.payment_status='paid'
   AND NEW.status IN ('paid','accepted_by_store','preparing','ready','waiting_courier','on_delivery')
   AND NEW.pickup_code IS NULL THEN
   NEW.pickup_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
 END IF;
 RETURN NEW;
END;$function$;


CREATE OR REPLACE FUNCTION public.enforce_order_fulfillment()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.fulfillment_type = 'service' then
    new.delivery_fee := 0;
    if new.courier_id is not null then raise exception 'Contratação de serviço não pode ter entregador'; end if;
    if new.status in ('waiting_courier','on_delivery','picked_up') then raise exception 'Contratação de serviço não usa fluxo de entrega'; end if;
  elsif new.fulfillment_type = 'pickup' then
    new.delivery_fee := 0;
    new.courier_id := null;
    new.delivery_address := null;
    new.delivery_street := null; new.delivery_number := null; new.delivery_complement := null;
    new.delivery_neighborhood := null; new.delivery_postal_code := null;
    new.delivery_latitude := null; new.delivery_longitude := null;
    new.delivery_geocode_source := null; new.delivery_geocode_verified_at := null;
    new.delivery_due_at := null;
    if new.status in ('waiting_courier','on_delivery','picked_up') then
      raise exception 'Retirada no local não usa fluxo de entregador';
    end if;
    if tg_op = 'INSERT' and not new.customer_code_is_birth_date and new.customer_pickup_code is null then
      new.customer_pickup_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    end if;
  end if;
  return new;
end;
$function$;


CREATE OR REPLACE FUNCTION public.claim_delivery(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Modo centralizado: apenas carteira interna obrigatória
IF NOT EXISTS (SELECT 1 FROM public.wallets w WHERE w.user_id=v_courier.user_id) THEN RAISE EXCEPTION 'Você precisa criar sua carteira antes de aceitar entregas.' USING errcode='P0001'; END IF;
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
  IF NOT v_order.customer_code_is_birth_date THEN
    v_pickup := coalesce(v_order.pickup_code, lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0'));
  v_delivery := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  END IF;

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
      VALUES(v_owner,'Entregador aceitou o pedido',CASE WHEN v_order.customer_code_is_birth_date THEN 'O entregador confirmará a coleta pelo número do pedido.' ELSE 'Aguarde o entregador para conferir o código de coleta.' END,
        'courier_coming',jsonb_build_object('orderId',p_order_id));
  END IF;
  INSERT INTO public.notifications(user_id,title,message,type,data)
    VALUES(v_order.client_id,'Entregador aceitou o pedido','Aguarde a coleta na loja para acompanhar a entrega.',
      'delivery_accepted',jsonb_build_object('orderId',p_order_id));
  RETURN jsonb_build_object('orderId',p_order_id,'pickupCode',v_pickup);
END;
$function$;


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
 IF v_code NOT IN (upper(left(v_order.id::text, 8)), upper(replace(v_order.id::text, '-', '')))
    AND (v_order.customer_code_is_birth_date OR v_code = '' OR upper(coalesce(v_delivery.pickup_code,'')) <> v_code) THEN
   RETURN jsonb_build_object('success',false,'status','invalid_code','message','O número informado não corresponde a este pedido.');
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
$function$;


CREATE OR REPLACE FUNCTION public.ce_start_store_delivery(p_order_id uuid, p_driver uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE o public.orders%ROWTYPE; driver_name text;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT public.ce_store_can(o.company_id, 'orders.manage') OR NOT o.store_delivery THEN
    RAISE EXCEPTION 'Pedido de entrega própria não encontrado' USING ERRCODE = '42501';
  END IF;
  IF o.status = 'picked_up' AND EXISTS (SELECT 1 FROM private.ce_store_deliveries
    WHERE order_id = o.id AND driver_id = p_driver) THEN RETURN; END IF;
  IF o.status NOT IN ('preparing', 'ready') OR o.courier_id IS NOT NULL
     OR (o.is_advance_order AND o.advance_resolution_status IS DISTINCT FROM 'accepted') THEN
    RAISE EXCEPTION 'O pedido precisa estar em preparo ou pronto para sair';
  END IF;
  SELECT name INTO driver_name FROM private.ce_store_drivers
    WHERE id = p_driver AND company_id = o.company_id AND active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Selecione um entregador ativo da loja'; END IF;
  INSERT INTO private.ce_store_deliveries (order_id, driver_id, driver_name, dispatched_by)
  VALUES (o.id, p_driver, driver_name, auth.uid());
  UPDATE public.orders SET status = 'picked_up', route_started_at = now(), updated_at = now(),
    delivery_code = CASE WHEN o.customer_code_is_birth_date THEN NULL ELSE lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0') END
  WHERE id = o.id;
  INSERT INTO public.notifications(user_id, title, message, type, data)
  VALUES (o.client_id, 'Saiu para entrega', 'Seu pedido saiu com a equipe da loja.',
    'order_on_delivery', jsonb_build_object('orderId', o.id));
END;
$function$;


CREATE OR REPLACE FUNCTION public.ce_confirm_store_delivery(p_order_id uuid, p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE o public.orders%ROWTYPE; proof private.ce_store_deliveries%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT public.ce_store_can(o.company_id, 'orders.manage') OR NOT o.store_delivery THEN
    RAISE EXCEPTION 'Pedido de entrega própria não encontrado' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO proof FROM private.ce_store_deliveries WHERE order_id = o.id;
  IF o.status = 'delivered' AND proof.verified_at IS NOT NULL THEN RETURN true; END IF;
  IF o.status <> 'picked_up' OR proof.order_id IS NULL THEN
    RAISE EXCEPTION 'O pedido precisa ter saído para entrega';
  END IF;
  IF o.customer_code_is_birth_date THEN
    IF NOT private.ce_verify_customer_order_code(o.id,p_code) THEN RETURN false; END IF;
  ELSE
  IF proof.failed_attempts >= 5 AND proof.attempt_window_at > now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'Limite de tentativas atingido. Aguarde até 15 minutos';
  END IF;
  IF p_code IS NULL OR p_code !~ '^[0-9]{6}$' OR o.delivery_code IS DISTINCT FROM p_code THEN
    UPDATE private.ce_store_deliveries
      SET failed_attempts = CASE WHEN attempt_window_at <= now() - interval '15 minutes' THEN 1 ELSE failed_attempts + 1 END,
          attempt_window_at = CASE WHEN attempt_window_at <= now() - interval '15 minutes' THEN now() ELSE attempt_window_at END
      WHERE order_id = o.id;
    RETURN false;
  END IF;
  END IF;
  IF o.payment_status = 'pending' AND o.payment_method IN ('card_on_delivery','cash_on_delivery') THEN
    UPDATE public.ce_offline_payments SET status = 'received', received_at = now(), updated_at = now()
      WHERE order_id = o.id AND status = 'pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'Registro de pagamento na entrega ausente'; END IF;
  END IF;
  UPDATE private.ce_store_deliveries SET verified_by = auth.uid(), verified_at = now() WHERE order_id = o.id;
  UPDATE public.orders SET status = 'delivered', delivered_at = now(), updated_at = now(), delivery_code = NULL,
    payment_status = CASE WHEN payment_method IN ('card_on_delivery','cash_on_delivery') THEN 'paid' ELSE payment_status END
  WHERE id = o.id;
  INSERT INTO public.notifications(user_id, title, message, type, data)
  VALUES (o.client_id, 'Pedido entregue', 'Entrega da loja confirmada com seu código.',
    'order_delivered', jsonb_build_object('orderId', o.id));
  RETURN true;
END;
$function$;


CREATE OR REPLACE FUNCTION public.confirm_delivery(p_order_id uuid, p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_order public.orders%ROWTYPE;
DECLARE v_delivery public.deliveries%ROWTYPE;
DECLARE v_courier public.couriers%ROWTYPE;
DECLARE v_owner uuid;
DECLARE v_remaining integer;
BEGIN
  IF auth.uid() IS NULL OR public.my_courier_id() IS NULL THEN RAISE EXCEPTION 'Nao autenticado'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.courier_id IS DISTINCT FROM public.my_courier_id() THEN
    RAISE EXCEPTION 'Entrega nao atribuida a este entregador';
  END IF;
  IF v_order.status <> 'picked_up' THEN
    RAISE EXCEPTION 'Confirme a coleta antes de concluir a entrega';
  END IF;
  SELECT * INTO v_delivery FROM public.deliveries WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(v_delivery.pickup_code_verified,false)
    OR coalesce(v_delivery.delivery_code_verified,false) THEN
    RAISE EXCEPTION 'Entrega nao esta pronta para conclusao';
  END IF;
  IF v_order.customer_code_is_birth_date THEN
    IF NOT private.ce_verify_customer_order_code(p_order_id,p_code) THEN RETURN false; END IF;
  ELSIF v_order.delivery_code IS NULL OR v_order.delivery_code IS DISTINCT FROM btrim(p_code) THEN
    INSERT INTO public.fraud_events(user_id,event_type,description,score_delta,metadata)
      VALUES(auth.uid(),'code_verification','Codigo de entrega incorreto',2,
        jsonb_build_object('order_id',p_order_id,'kind','delivery','ok',false));
    RETURN false;
  END IF;
  SELECT * INTO v_courier FROM public.couriers WHERE id = v_order.courier_id FOR UPDATE;
  UPDATE public.deliveries SET delivery_code_verified = true, status = 'delivered',
    delivered_time = now() WHERE id = v_delivery.id;
  UPDATE public.orders SET status = 'delivered',
    payment_status = CASE WHEN payment_status='pending' AND payment_method IN ('card_on_delivery','cash_on_delivery')
      THEN 'paid' ELSE payment_status END
  WHERE id = p_order_id;
  SELECT count(*) INTO v_remaining FROM public.orders
    WHERE courier_id = v_courier.id AND status IN ('on_delivery','picked_up');
  UPDATE public.couriers SET availability_status = CASE WHEN v_remaining >=
    greatest(1,coalesce(v_courier.active_delivery_limit,3)) THEN 'busy' ELSE 'online' END
    WHERE id = v_courier.id;
  IF v_order.payment_method IN ('card_on_delivery','cash_on_delivery') THEN
    -- O código do cliente comprova a entrega. A plataforma registra o recebimento
    -- externo, mas NÃO inventa saldo ASAAS nem executa o split de recursos inexistentes.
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
$function$;


CREATE OR REPLACE FUNCTION public.confirm_customer_pickup(p_order_id uuid, p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_order public.orders%rowtype; v_owner uuid;
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.fulfillment_type <> 'pickup' or not (public.owns_company(v_order.company_id) or public.is_admin()) then
    raise exception 'Pedido de retirada não encontrado ou sem permissão'; end if;
  if v_order.status <> 'ready' or v_order.customer_pickup_verified_at is not null then
    raise exception 'Pedido ainda não está pronto ou já foi retirado'; end if;
  IF v_order.customer_code_is_birth_date THEN
    IF NOT private.ce_verify_customer_order_code(p_order_id,p_code) THEN RETURN false; END IF;
  ELSE
  if p_code !~ '^\d{6}$' or v_order.customer_pickup_code is distinct from p_code then return false; end if;
  END IF;
  update public.orders set customer_pickup_verified_at=now(),customer_pickup_code=null,status='delivered',
    payment_status=case when payment_method in ('card_on_delivery','cash_on_delivery') then 'paid' else payment_status end,
    delivered_at=now(),updated_at=now() where id=p_order_id;
  if v_order.payment_method in ('card_on_delivery','cash_on_delivery') then
    update public.ce_offline_payments set status='received',received_at=now(),updated_at=now()
      where order_id=p_order_id and status='pending';
    if not found then raise exception 'Registro de pagamento presencial ausente'; end if;
  end if;
  select owner_id into v_owner from public.companies where id=v_order.company_id;
  insert into public.notifications(user_id,title,message,type,data)
    values(v_order.client_id,'Retirada confirmada','Sua retirada foi confirmada com segurança pelo código.',
      'order_delivered',jsonb_build_object('orderId',p_order_id,'fulfillmentType','pickup'));
  if v_owner is not null then insert into public.notifications(user_id,title,message,type,data)
    values(v_owner,'Pedido retirado','O cliente retirou o pedido no estabelecimento.',
      'order_delivered',jsonb_build_object('orderId',p_order_id,'fulfillmentType','pickup')); end if;
  return true;
end;
$function$;


CREATE OR REPLACE FUNCTION public.get_order_code(p_order_id uuid, p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE o public.orders%ROWTYPE; v_enabled boolean;
BEGIN
 IF auth.uid() IS NULL OR p_kind NOT IN ('pickup','delivery') THEN RETURN NULL; END IF;
 SELECT * INTO o FROM public.orders WHERE id=p_order_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF o.customer_code_is_birth_date THEN
  IF p_kind='delivery' AND o.client_id=auth.uid() AND o.status='picked_up' AND o.fulfillment_type='delivery' THEN
    RETURN (SELECT code FROM private.ce_customer_order_codes WHERE order_id=o.id AND verified_at IS NULL);
  END IF;
  RETURN NULL;
 END IF;
 IF o.store_delivery THEN
  IF p_kind='delivery' AND o.client_id=auth.uid() AND o.status='picked_up' THEN RETURN o.delivery_code; END IF;
  RETURN NULL;
 END IF;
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
END $function$;


CREATE OR REPLACE FUNCTION private.guard_order_financial_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
begin
  if pg_trigger_depth() = 1 and coalesce(auth.jwt() ->> 'role', '') in ('anon', 'authenticated') then
    if new.client_id is distinct from old.client_id
      or new.company_id is distinct from old.company_id
      or new.total_price is distinct from old.total_price
      or new.delivery_fee is distinct from old.delivery_fee
      or (new.payment_status is distinct from old.payment_status and not (
        new.status = 'delivered' and (
          (old.status = 'picked_up' and new.fulfillment_type = 'delivery')
          or (old.status = 'ready' and new.fulfillment_type = 'pickup' and new.customer_code_is_birth_date)
        )
        and old.payment_status = 'pending' and new.payment_status = 'paid'
        and old.payment_method in ('card_on_delivery','cash_on_delivery')
      ))
      or new.payment_method is distinct from old.payment_method
      or new.coupon_id is distinct from old.coupon_id
      or new.discount_amount is distinct from old.discount_amount
      or new.subtotal_products is distinct from old.subtotal_products
      or new.platform_fee is distinct from old.platform_fee
      or new.discount is distinct from old.discount
      or new.additional_fee is distinct from old.additional_fee
      or new.gross_total is distinct from old.gross_total
      or new.provider_fee is distinct from old.provider_fee
      or new.store_net is distinct from old.store_net
      or new.platform_net is distinct from old.platform_net
      or new.courier_net is distinct from old.courier_net
      or new.refund_total is distinct from old.refund_total
      or new.fulfillment_type is distinct from old.fulfillment_type
    then
      raise exception using errcode = '42501', message = 'Campos financeiros do pedido só podem ser alterados pelo servidor.';
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_customer_pickup_code(p_order_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o public.orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO o FROM public.orders WHERE id=p_order_id;
  IF NOT FOUND OR o.client_id IS DISTINCT FROM auth.uid() OR o.fulfillment_type <> 'pickup'
     OR o.status <> 'ready' OR o.customer_pickup_verified_at IS NOT NULL THEN RETURN NULL; END IF;
  IF o.customer_code_is_birth_date THEN
    RETURN (SELECT code FROM private.ce_customer_order_codes WHERE order_id=p_order_id AND verified_at IS NULL);
  END IF;
  RETURN o.customer_pickup_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.ce_receipt_pickup_code(p_order_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_order public.orders%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Autenticação necessária' USING errcode='42501'; END IF;
 SELECT * INTO v_order FROM public.orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND OR NOT (public.owns_company(v_order.company_id) OR public.is_admin()) THEN
   RAISE EXCEPTION 'Pedido não encontrado ou acesso negado' USING errcode='42501';
 END IF;
 IF v_order.customer_code_is_birth_date OR v_order.store_delivery THEN RETURN NULL; END IF;
 IF v_order.fulfillment_type IS DISTINCT FROM 'delivery'
   OR v_order.payment_status IS DISTINCT FROM 'paid'
   OR v_order.status NOT IN ('paid','accepted_by_store','preparing','ready','waiting_courier','on_delivery','picked_up','delivered')
 THEN RETURN NULL; END IF;
 IF v_order.pickup_code IS NULL AND v_order.status NOT IN ('picked_up','delivered') THEN
   UPDATE public.orders SET pickup_code=lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text,6,'0')
   WHERE id=p_order_id AND pickup_code IS NULL RETURNING * INTO v_order;
 END IF;
 RETURN v_order.pickup_code;
END;$function$;

create or replace function public.ce_workspace_data(p_scope text,p_section text,p_company uuid default null,p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;perm text;begin
 if p_scope is null or p_scope not in('store','platform') then raise exception 'Escopo inválido';end if;
 if p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'Página inválida';end if;
 if p_scope='store' then
 perm:=case p_section when 'products' then 'inventory.manage' when 'orders' then 'orders.manage' when 'payments' then 'payments.read' when 'settings' then 'settings.manage' else null end;
 if perm is null or not public.ce_store_can(p_company,perm) then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_section='products' then select coalesce(jsonb_agg(x),'[]') into result from(select id,name,stock,is_available,price from public.products where company_id=p_company order by id limit 50 offset p_offset)x;
 elsif p_section='orders' then select coalesce(jsonb_agg(x),'[]') into result from(select id,status,total_price,created_at,delivery_address,fulfillment_type,store_delivery,customer_code_is_birth_date from public.orders where company_id=p_company order by created_at desc,id limit 50 offset p_offset)x;
 elsif p_section='payments' then select coalesce(jsonb_agg(x),'[]') into result from(select id,status,payment_status,total_price,created_at from public.orders where company_id=p_company order by created_at desc,id limit 50 offset p_offset)x;
 else select to_jsonb(x) into result from(select id,name,description,phone from public.companies where id=p_company)x;end if;
 else
 perm:=case p_section when 'customers' then 'customers.read' when 'support' then 'support.manage' when 'plans' then 'plans.manage' when 'contracts' then 'plans.manage' when 'finance-customers' then 'plans.manage' when 'prospects' then 'registrations.create' when 'operations' then 'operations.view' else null end;
 if perm is null or not public.staff_has_permission(perm) then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_section='operations' then select jsonb_build_object('stores',(select count(*) from public.companies),'orders',(select count(*) from public.orders),'preparing',(select count(*) from public.orders where status='preparing'),'ready',(select count(*) from public.orders where status='ready')) into result;
 elsif p_section='finance-customers' then select coalesce(jsonb_agg(x),'[]') into result from(select id,name from public.companies order by name,id limit 50 offset p_offset)x;
 elsif p_section='customers' then select coalesce(jsonb_agg(x),'[]') into result from(select id,name,city,state,status,email,phone from public.companies order by created_at desc,id limit 50 offset p_offset)x;
 elsif p_section='support' then select coalesce(jsonb_agg(x),'[]') into result from(select t.id,t.subject,t.message,t.status,t.created_at,t.user_id,u.user_type as origin from public.support_tickets t left join public.users u on u.id=t.user_id order by t.created_at desc,t.id limit 50 offset p_offset)x;
 elsif p_section='plans' then select coalesce(jsonb_agg(x),'[]') into result from(select id,name,monthly_price,is_active from public.merchant_plans order by created_at desc,id limit 50 offset p_offset)x;
 elsif p_section='contracts' then select coalesce(jsonb_agg(x),'[]') into result from(select k.company_id,c.name as company_name,k.plan_id,k.negotiated_price,k.promotion_price,k.promotion_until,k.status from public.merchant_contracts k join public.companies c on c.id=k.company_id order by k.updated_at desc,k.company_id limit 50 offset p_offset)x;
 else select coalesce(jsonb_agg(x),'[]') into result from(select p.id,p.business_name,p.owner_email,p.city,p.company_id,p.created_at,i.id as invite_id,i.delivery_status,i.accepted_at,i.revoked_at,i.expires_at from public.merchant_prospects p left join lateral(select * from public.access_invitations where prospect_id=p.id order by created_at desc,id desc limit 1)i on true where p.seller_id=auth.uid() or public.ce_is_principal() order by p.created_at desc,p.id limit 50 offset p_offset)x;end if;
 end if;return result;end $$;
