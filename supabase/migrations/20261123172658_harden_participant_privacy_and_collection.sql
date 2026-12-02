-- Restrict full courier rows to their owner and authorized reviewers.
ALTER POLICY couriers_select_self ON public.couriers USING (user_id=(SELECT auth.uid()) OR (SELECT public.is_admin()));
REVOKE ALL ON public.couriers FROM anon,PUBLIC;
DO $$ DECLARE cols text; BEGIN
 SELECT string_agg(quote_ident(attname),',') INTO cols FROM pg_attribute WHERE attrelid='public.couriers'::regclass AND attnum>0 AND NOT attisdropped;
 EXECUTE format('REVOKE SELECT (%s),INSERT (%s),UPDATE (%s),REFERENCES (%s) ON public.couriers FROM anon,PUBLIC',cols,cols,cols,cols);
END $$;
GRANT SELECT(id,user_id,nome,telefone,vehicle_type,rating,latitude,longitude,location_accuracy_m,location_updated_at,last_location_update) ON public.couriers TO ce_catalog_reader;
GRANT SELECT(id,name,phone) ON public.users TO ce_catalog_reader;
GRANT SELECT(status) ON public.orders TO ce_catalog_reader;
CREATE POLICY couriers_contact_projection ON public.couriers FOR SELECT TO ce_catalog_reader USING(true);
CREATE POLICY users_contact_projection ON public.users FOR SELECT TO ce_catalog_reader USING(true);
CREATE VIEW public.order_couriers WITH(security_barrier=true,security_invoker=false) AS
 SELECT c.id,c.user_id,coalesce(u.name,c.nome) name,coalesce(u.phone,c.telefone) phone,c.vehicle_type,c.rating,
  c.latitude,c.longitude,c.location_accuracy_m,c.location_updated_at,c.last_location_update
 FROM public.couriers c LEFT JOIN public.users u ON u.id=c.user_id
 WHERE (SELECT auth.uid()) IS NOT NULL AND (c.user_id=(SELECT auth.uid()) OR (SELECT public.is_admin()) OR
  EXISTS(SELECT 1 FROM public.orders o WHERE o.courier_id=c.id AND o.status IN ('on_delivery','picked_up')
   AND (o.client_id=(SELECT auth.uid()) OR public.owns_company(o.company_id))));
GRANT CREATE ON SCHEMA public TO ce_catalog_reader;
ALTER VIEW public.order_couriers OWNER TO ce_catalog_reader;
REVOKE CREATE ON SCHEMA public FROM ce_catalog_reader;
REVOKE ALL ON public.order_couriers FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.order_couriers TO authenticated;

-- Dedicated role prevents widening the existing contact views when exposing offers.
CREATE ROLE ce_dispatch_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT ce_dispatch_reader TO postgres;
GRANT USAGE ON SCHEMA public,auth TO ce_dispatch_reader;
GRANT EXECUTE ON FUNCTION auth.uid() TO ce_dispatch_reader;
GRANT SELECT(id,company_id,courier_id,status,delivery_fee,created_at,delivery_city,delivery_state,
 estimated_delivery_minutes,fulfillment_type,payment_status,payment_method) ON public.orders TO ce_dispatch_reader;
GRANT SELECT(id,name,city,state,city_id,status) ON public.companies TO ce_dispatch_reader;
GRANT SELECT(user_id,city,state,approval_status,availability_status) ON public.couriers TO ce_dispatch_reader;
GRANT SELECT(id,city_id,is_blocked) ON public.users TO ce_dispatch_reader;
CREATE POLICY orders_offer_projection ON public.orders FOR SELECT TO ce_dispatch_reader USING(status='waiting_courier' AND courier_id IS NULL);
CREATE POLICY companies_offer_projection ON public.companies FOR SELECT TO ce_dispatch_reader USING(status='aprovado');
CREATE POLICY couriers_offer_self ON public.couriers FOR SELECT TO ce_dispatch_reader USING(user_id=(SELECT auth.uid()));
CREATE POLICY users_offer_self ON public.users FOR SELECT TO ce_dispatch_reader USING(id=(SELECT auth.uid()));
CREATE VIEW public.courier_order_offers WITH(security_barrier=true,security_invoker=false) AS
 SELECT o.id,o.company_id,o.status,o.delivery_fee,o.created_at,o.fulfillment_type,
  coalesce(o.delivery_city,c.city) delivery_city,coalesce(o.delivery_state,c.state) delivery_state,
  o.estimated_delivery_minutes,
  jsonb_build_object('name',c.name,'city',c.city,'state',c.state) company
 FROM public.orders o JOIN public.companies c ON c.id=o.company_id
 WHERE o.status='waiting_courier' AND o.courier_id IS NULL AND o.fulfillment_type='delivery'
 AND (o.payment_status='paid' OR (o.payment_status='pending' AND o.payment_method IN ('cash_on_delivery','card_on_delivery')))
 AND EXISTS(SELECT 1 FROM public.couriers me JOIN public.users u ON u.id=me.user_id
  WHERE me.user_id=(SELECT auth.uid()) AND coalesce(u.is_blocked,false)=false AND me.approval_status='aprovado' AND me.availability_status IN ('online','busy')
  AND ((u.city_id IS NOT NULL AND c.city_id IS NOT NULL AND u.city_id=c.city_id)
   OR (u.city_id IS NULL OR c.city_id IS NULL) AND nullif(btrim(me.city),'') IS NOT NULL
    AND lower(btrim(me.city))=lower(btrim(coalesce(o.delivery_city,c.city)))
    AND upper(btrim(me.state))=upper(btrim(coalesce(o.delivery_state,c.state)))));
GRANT CREATE ON SCHEMA public TO ce_dispatch_reader;
ALTER VIEW public.courier_order_offers OWNER TO ce_dispatch_reader;
REVOKE CREATE ON SCHEMA public FROM ce_dispatch_reader;
REVOKE ALL ON public.courier_order_offers FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.courier_order_offers TO authenticated;
ALTER POLICY orders_select_participants ON public.orders USING
 (client_id=(SELECT auth.uid()) OR public.owns_company(company_id) OR courier_id=(SELECT public.my_courier_id()) OR (SELECT public.is_admin()));

-- Ownership check reusable by legacy privileged RPCs, including nested calls.
CREATE OR REPLACE FUNCTION private.ce_assert_user_access(p_user_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN
 IF (auth.jwt()->>'role')='service_role' OR
   (current_setting('role',true)='none' AND session_user IN ('postgres','supabase_admin')) THEN RETURN; END IF;
 IF auth.uid() IS NULL OR (p_user_id IS DISTINCT FROM auth.uid() AND NOT public.is_admin()) THEN
  RAISE EXCEPTION 'Acesso restrito' USING ERRCODE='42501';
 END IF;
END $$;
REVOKE ALL ON FUNCTION private.ce_assert_user_access(uuid) FROM PUBLIC,anon,authenticated;

CREATE TABLE private.ce_code_attempts(user_id uuid NOT NULL,action text NOT NULL,bucket bigint NOT NULL,n integer NOT NULL,
 PRIMARY KEY(user_id,action,bucket));
ALTER TABLE private.ce_code_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ce_code_attempts FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.ce_code_attempt(p_action text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE v_n int; BEGIN
 IF auth.uid() IS NULL THEN RETURN false; END IF;
 INSERT INTO private.ce_code_attempts VALUES(auth.uid(),'global',floor(extract(epoch from now())/900)::bigint,1) ON CONFLICT(user_id,action,bucket) DO UPDATE SET n=ce_code_attempts.n+1 RETURNING n INTO v_n;
 IF v_n>30 THEN RETURN false; END IF;
 INSERT INTO private.ce_code_attempts VALUES(auth.uid(),p_action,floor(extract(epoch from now())/900)::bigint,1)
 ON CONFLICT(user_id,action,bucket) DO UPDATE SET n=ce_code_attempts.n+1 RETURNING n INTO v_n;
 DELETE FROM private.ce_code_attempts WHERE user_id=auth.uid() AND bucket<floor(extract(epoch from now())/900)::bigint-96;
 RETURN v_n<=5;
END $$;
REVOKE ALL ON FUNCTION private.ce_code_attempt(text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.ce_guard_courier_insert() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN
 IF (auth.jwt()->>'role')='authenticated' AND NOT public.is_admin() AND NOT public.staff_has_permission('registrations.review') THEN
  NEW.approval_status:='pendente';NEW.availability_status:='offline';NEW.is_online:=false;
  NEW.approved_at:=NULL;NEW.approved_by:=NULL;NEW.active_delivery_limit:=3;NEW.total_deliveries:=0;NEW.rating:=0;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.ce_guard_courier_insert() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_guard_courier_insert BEFORE INSERT ON public.couriers FOR EACH ROW EXECUTE FUNCTION private.ce_guard_courier_insert();
NOTIFY pgrst,'reload schema';

CREATE TABLE private.ce_collection_receipts(order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,code text NOT NULL CHECK(code ~ '^[0-9]{6}$'));
ALTER TABLE private.ce_collection_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ce_collection_receipts FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.ce_store_collection_code(p_order_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE o public.orders%rowtype;v_code text; BEGIN
 IF auth.uid() IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO o FROM public.orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND OR NOT (public.owns_company(o.company_id) OR public.is_admin()) OR o.fulfillment_type<>'delivery'
  OR o.store_delivery OR o.status IN ('delivered','cancelled','refunded') THEN RETURN NULL; END IF;
 INSERT INTO private.ce_collection_receipts(order_id,code)
 VALUES(o.id,lpad((((('x'||encode(extensions.gen_random_bytes(4),'hex'))::bit(32)::bigint)%1000000))::text,6,'0'))
 ON CONFLICT(order_id) DO NOTHING;
 SELECT code INTO v_code FROM private.ce_collection_receipts WHERE order_id=o.id;
 RETURN v_code;
END $$;
REVOKE ALL ON FUNCTION public.ce_store_collection_code(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_store_collection_code(uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION private.ce_clear_collection_receipt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF NEW.status IN ('delivered','cancelled','refunded') THEN DELETE FROM private.ce_collection_receipts WHERE order_id=NEW.id; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.ce_clear_collection_receipt() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER ce_clear_collection_receipt AFTER UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION private.ce_clear_collection_receipt();


-- Authenticated ownership guards on privileged RPCs.
CREATE OR REPLACE FUNCTION public.get_last_user_session(p_user_id uuid)
 RETURNS TABLE(id uuid, ip character varying, latitude numeric, longitude numeric, device_info jsonb, city character varying, state character varying, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
 PERFORM private.ce_assert_user_access(p_user_id);
  RETURN QUERY
  SELECT 
    us.id,
    us.ip,
    us.latitude,
    us.longitude,
    us.device_info,
    us.city,
    us.state,
    us.created_at
  FROM user_sessions us
  WHERE us.user_id = p_user_id
  ORDER BY us.created_at DESC
  LIMIT 1;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.check_device_change(p_user_id uuid, p_device_info jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_last_session RECORD;
  v_result JSONB;
  v_same_device BOOLEAN;
BEGIN
 PERFORM private.ce_assert_user_access(p_user_id);
  -- Obter última sessão
  SELECT * INTO v_last_session
  FROM public.get_last_user_session(p_user_id);
  
  -- Se não há sessão anterior
  IF v_last_session.id IS NULL OR v_last_session.device_info IS NULL THEN
    RETURN jsonb_build_object(
      'suspicious', false,
      'reason', 'no_previous_session',
      'is_new_device', true
    );
  END IF;
  
  -- Comparar device fingerprint
  -- Usamos user_agent como identificador principal
  v_same_device := (
    v_last_session.device_info->>'user_agent' = p_device_info->>'user_agent'
    AND 
    v_last_session.device_info->>'device_id' = p_device_info->>'device_id'
  );
  
  IF NOT v_same_device THEN
    v_result := jsonb_build_object(
      'suspicious', true,
      'reason', 'device_change',
      'is_new_device', true,
      'previous_device', v_last_session.device_info->>'device_id',
      'new_device', p_device_info->>'device_id'
    );
  ELSE
    v_result := jsonb_build_object(
      'suspicious', false,
      'reason', 'same_device',
      'is_new_device', false
    );
  END IF;
  
  RETURN v_result;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.check_impossible_travel(p_user_id uuid, p_new_lat numeric, p_new_lon numeric, p_max_speed_kmh numeric DEFAULT 800.00)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_last_session RECORD;
  v_distance_km DECIMAL(10, 2);
  v_time_diff_hours DECIMAL(10, 4);
  v_speed_kmh DECIMAL(10, 2);
  v_result JSONB;
BEGIN
 PERFORM private.ce_assert_user_access(p_user_id);
  -- Obter última sessão
  SELECT * INTO v_last_session
  FROM public.get_last_user_session(p_user_id);
  
  -- Se não há sessão anterior, não há como verificar
  IF v_last_session.id IS NULL OR v_last_session.latitude IS NULL OR v_last_session.longitude IS NULL THEN
    RETURN jsonb_build_object(
      'suspicious', false,
      'reason', 'no_previous_session'
    );
  END IF;
  
  -- Calcular distância
  v_distance_km := public.calculate_distance(
    v_last_session.latitude,
    v_last_session.longitude,
    p_new_lat,
    p_new_lon
  );
  
  -- Calcular diferença de tempo em horas
  v_time_diff_hours := EXTRACT(EPOCH FROM (NOW() - v_last_session.created_at)) / 3600.00;
  
  -- Evitar divisão por zero
  IF v_time_diff_hours <= 0 THEN
    v_time_diff_hours := 0.001; -- 3.6 segundos mínimo
  END IF;
  
  -- Calcular velocidade
  v_speed_kmh := v_distance_km / v_time_diff_hours;
  
  -- Verificar se velocidade é impossível
  IF v_speed_kmh > p_max_speed_kmh THEN
    v_result := jsonb_build_object(
      'suspicious', true,
      'reason', 'impossible_travel',
      'distance_km', v_distance_km,
      'time_hours', ROUND(v_time_diff_hours, 4),
      'speed_kmh', ROUND(v_speed_kmh, 2),
      'max_speed_kmh', p_max_speed_kmh,
      'last_lat', v_last_session.latitude,
      'last_lon', v_last_session.longitude,
      'new_lat', p_new_lat,
      'new_lon', p_new_lon
    );
  ELSE
    v_result := jsonb_build_object(
      'suspicious', false,
      'reason', 'normal',
      'distance_km', v_distance_km,
      'time_hours', ROUND(v_time_diff_hours, 4),
      'speed_kmh', ROUND(v_speed_kmh, 2)
    );
  END IF;
  
  RETURN v_result;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.check_state_change(p_user_id uuid, p_new_state character varying)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_last_session RECORD;
  v_result JSONB;
BEGIN
 PERFORM private.ce_assert_user_access(p_user_id);
  -- Obter última sessão
  SELECT * INTO v_last_session
  FROM public.get_last_user_session(p_user_id);
  
  -- Se não há sessão anterior
  IF v_last_session.id IS NULL OR v_last_session.state IS NULL THEN
    RETURN jsonb_build_object(
      'suspicious', false,
      'reason', 'no_previous_session'
    );
  END IF;
  
  -- Verificar mudança de estado em menos de 1 hora
  IF v_last_session.state != p_new_state 
     AND v_last_session.state = 'SP'
     AND EXTRACT(EPOCH FROM (NOW() - v_last_session.created_at)) < 3600 THEN
     
    v_result := jsonb_build_object(
      'suspicious', true,
      'reason', 'state_change_impossible',
      'from_state', v_last_session.state,
      'to_state', p_new_state,
      'time_diff_seconds', EXTRACT(EPOCH FROM (NOW() - v_last_session.created_at))
    );
  ELSE
    v_result := jsonb_build_object(
      'suspicious', false,
      'reason', 'normal_state_change',
      'from_state', v_last_session.state,
      'to_state', p_new_state
    );
  END IF;
  
  RETURN v_result;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_user_risk_status(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_row RECORD;
BEGIN
 PERFORM private.ce_assert_user_access(p_user_id);
  SELECT COALESCE(fraud_score,0) AS fraud_score,
         COALESCE(risk_level,'low') AS risk_level,
         COALESCE(fraud_flag,false) AS fraud_flag,
         COALESCE(requires_biometric,false) AS requires_biometric
    INTO v_row
    FROM public.profiles WHERE id = p_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('fraud_score', 0, 'risk_level', 'low',
                              'fraud_flag', false, 'requires_biometric', false,
                              'is_blocked', false);
  END IF;

  RETURN jsonb_build_object(
    'fraud_score', v_row.fraud_score,
    'risk_level', v_row.risk_level,
    'fraud_flag', v_row.fraud_flag,
    'requires_biometric', v_row.requires_biometric,
    'is_blocked', v_row.risk_level = 'blocked'
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.is_user_fraud_blocked(p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_risk_level TEXT;
BEGIN
 PERFORM private.ce_assert_user_access(p_user_id);
  SELECT risk_level INTO v_risk_level
  FROM public.profiles
  WHERE id = p_user_id;
  
  RETURN COALESCE(v_risk_level, 'low') = 'critical';
END;
$function$
;
CREATE OR REPLACE FUNCTION public.register_fraud(p_user_id uuid, p_fraud_type text, p_description text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
 PERFORM private.ce_assert_user_access(p_user_id);
  -- Inserir log de fraude
  INSERT INTO public.fraud_logs (user_id, event, description)
  VALUES (p_user_id, p_fraud_type, p_description);
  
  -- Atualizar perfil do usuário com flag de fraude (se existir)
  UPDATE public.profiles
  SET 
    fraud_flag = true,
    fraud_reason = p_fraud_type,
    updated_at = NOW()
  WHERE id = p_user_id;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.update_fraud_score(p_user_id uuid, p_event_type text, p_description text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_delta INTEGER;
  v_score INTEGER;
  v_level TEXT;
BEGIN
 PERFORM private.ce_assert_user_access(p_user_id);
  v_delta := CASE p_event_type
    WHEN 'duplicate_biometric'  THEN 60
    WHEN 'duplicate_cpf'        THEN 50
    WHEN 'blocked_device'       THEN 40
    WHEN 'impossible_travel'    THEN 30
    WHEN 'multiple_accounts'    THEN 25
    WHEN 'state_mismatch'       THEN 15
    WHEN 'new_device'           THEN 10
    WHEN 'code_verification'    THEN 2
    WHEN 'manual_review'        THEN 20
    ELSE 5
  END;

  INSERT INTO public.profiles (id, fraud_score)
  VALUES (p_user_id, LEAST(100, v_delta))
  ON CONFLICT (id) DO UPDATE
    SET fraud_score = GREATEST(0, LEAST(100, COALESCE(public.profiles.fraud_score, 0) + v_delta)),
        updated_at  = NOW()
  RETURNING fraud_score INTO v_score;

  v_level := CASE
    WHEN v_score >= 80 THEN 'blocked'
    WHEN v_score >= 50 THEN 'high'
    WHEN v_score >= 25 THEN 'medium'
    ELSE 'low'
  END;

  UPDATE public.profiles
     SET risk_level = v_level,
         fraud_flag = (v_level IN ('high','blocked'))
   WHERE id = p_user_id;

  INSERT INTO public.fraud_events (user_id, event_type, description, score_delta, metadata)
  VALUES (p_user_id, p_event_type, p_description, v_delta, COALESCE(p_metadata, '{}'::jsonb));

  RETURN jsonb_build_object('fraud_score', v_score, 'risk_level', v_level, 'score_delta', v_delta);
END;
$function$
;
CREATE OR REPLACE FUNCTION public.reset_fraud_score(p_user_id uuid, p_admin_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Zerar score e decisao administrativa. p_admin_id serve para registro:
  -- quem autoriza e sempre o usuario autenticado, nunca o id enviado.
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem zerar o score de fraude';
  END IF;

  UPDATE public.profiles
     SET fraud_score = 0, risk_level = 'low', fraud_flag = false,
         fraud_reason = NULL, updated_at = NOW()
   WHERE id = p_user_id;

  INSERT INTO public.fraud_events (user_id, event_type, description, score_delta, metadata)
  VALUES (p_user_id, 'score_reset', 'Score zerado por administrador', 0,
          jsonb_build_object('admin_id', auth.uid()));

  RETURN jsonb_build_object('fraud_score', 0, 'risk_level', 'low');
END;
$function$
;
CREATE OR REPLACE FUNCTION public.protect_courier_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ BEGIN IF auth.uid() IS NULL OR public.is_admin() OR public.staff_has_permission('registrations.review') THEN RETURN NEW; END IF; NEW.approval_status:=OLD.approval_status; NEW.approved_at:=OLD.approved_at; NEW.approved_by:=OLD.approved_by; NEW.blocked_reason:=OLD.blocked_reason; NEW.rejection_reason:=OLD.rejection_reason; NEW.total_deliveries:=OLD.total_deliveries; NEW.rating:=OLD.rating; NEW.active_delivery_limit:=OLD.active_delivery_limit; NEW.punctuality_score:=OLD.punctuality_score; NEW.on_time_deliveries:=OLD.on_time_deliveries; NEW.late_deliveries:=OLD.late_deliveries; IF OLD.approval_status<>'aprovado' THEN NEW.availability_status:='offline'; NEW.is_online:=false; END IF; RETURN NEW; END $function$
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
 INSERT INTO public.ce_collection_audit(order_id,delivery_id,courier_id,method)
   VALUES(p_order_id,v_delivery.id,v_courier,p_method) ON CONFLICT(order_id) DO NOTHING;
 INSERT INTO public.notifications(user_id,title,message,type,data)
   VALUES(v_order.client_id,'Pedido coletado','O entregador retirou seu pedido e está a caminho.',
    'delivery_picked_up',jsonb_build_object('orderId',p_order_id));
 RETURN jsonb_build_object('success',true,'status','collected','message','Pedido coletado com sucesso.',
  'pedido_id',p_order_id,'entrega_id',v_delivery.id,'entregador_id',v_courier,
  'collected_at',now());
END;
$function$
;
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
$function$
;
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
 IF NOT private.ce_code_attempt('confirm_delivery:'||p_order_id::text) THEN RETURN false; END IF;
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
$function$
;
CREATE OR REPLACE FUNCTION public.verify_order_code(p_order_id uuid, p_code text, p_kind text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_order public.orders%ROWTYPE;
DECLARE v_expected text;
BEGIN
 IF NOT private.ce_code_attempt('verify_order_code:'||p_order_id::text) THEN RETURN false; END IF;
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
$function$
;
CREATE OR REPLACE FUNCTION public.ce_confirm_delivery_request_pickup(p_request_id uuid, p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_request public.delivery_requests%rowtype; v_courier uuid;
BEGIN
 IF NOT private.ce_code_attempt('ce_confirm_delivery_request_pickup:'||p_request_id::text) THEN RETURN false; END IF;
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  select id into v_courier from public.couriers where user_id=auth.uid();
  select * into v_request from public.delivery_requests where id=p_request_id for update;
  if not found or v_request.courier_id is distinct from v_courier or v_request.status <> 'assigned' then raise exception 'Coleta indisponível'; end if;
  if p_code !~ '^\d{6}$' or v_request.pickup_code_hash is distinct from encode(extensions.digest(p_code,'sha256'),'hex') then return false; end if;
  update public.delivery_requests set status='picked_up',picked_up_at=now(),updated_at=now() where id=p_request_id;
  return true;
end; $function$
;
CREATE OR REPLACE FUNCTION public.ce_confirm_delivery_request_delivery(p_request_id uuid, p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_request public.delivery_requests%rowtype; v_courier uuid; v_owner uuid;
BEGIN
 IF NOT private.ce_code_attempt('ce_confirm_delivery_request_delivery:'||p_request_id::text) THEN RETURN false; END IF;
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  select id into v_courier from public.couriers where user_id=auth.uid();
  select * into v_request from public.delivery_requests where id=p_request_id for update;
  if not found or v_request.courier_id is distinct from v_courier or v_request.status not in ('picked_up','in_transit') then raise exception 'Entrega indisponível'; end if;
  if p_code !~ '^\d{6}$' or v_request.delivery_code_hash is distinct from encode(extensions.digest(p_code,'sha256'),'hex') then return false; end if;
  update public.delivery_requests set status='delivered',delivered_at=now(),updated_at=now(),
    merchandise_payment_status=case when merchandise_payment_status='pending_collection' then 'received' else merchandise_payment_status end,
    delivery_fee_payment_status=case when delivery_fee_payer='recipient' and delivery_fee_payment_status='pending' then 'received' else delivery_fee_payment_status end
    where id=p_request_id;
  update public.couriers set availability_status='online',updated_at=now() where id=v_courier;
  select owner_id into v_owner from public.companies where id=v_request.company_id;
  if v_owner is not null then insert into public.notifications(user_id,title,message,type,data)
    values(v_owner,'Envio concluído','A entrega externa foi confirmada pelo código do destinatário.','delivery_completed',jsonb_build_object('deliveryRequestId',p_request_id)); end if;
  return true;
end; $function$
;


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
  IF EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_blocked IS TRUE) THEN RAISE EXCEPTION 'Conta bloqueada'; END IF;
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
  IF NOT EXISTS(SELECT 1 FROM public.companies c JOIN public.users u ON u.id=auth.uid()
    WHERE c.id=v_order.company_id AND c.status='aprovado' AND
    ((u.city_id IS NOT NULL AND c.city_id IS NOT NULL AND u.city_id=c.city_id)
    OR ((u.city_id IS NULL OR c.city_id IS NULL) AND nullif(btrim(v_courier.city),'') IS NOT NULL
      AND lower(btrim(v_courier.city))=lower(btrim(coalesce(v_order.delivery_city,c.city)))
      AND upper(btrim(v_courier.state))=upper(btrim(coalesce(v_order.delivery_state,c.state)))))) THEN
    RAISE EXCEPTION 'Entrega fora da cidade de operação';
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
$function$
;
ALTER FUNCTION ce_pagbank_homologation.prevent_audit_mutation() SET search_path='';

CREATE OR REPLACE FUNCTION private.ce_guard_order_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN
 IF current_user IN ('anon','authenticated') AND (
  NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.company_id IS DISTINCT FROM OLD.company_id
  OR NEW.courier_id IS DISTINCT FROM OLD.courier_id OR NEW.pickup_code IS DISTINCT FROM OLD.pickup_code
  OR NEW.delivery_code IS DISTINCT FROM OLD.delivery_code OR NEW.customer_pickup_code IS DISTINCT FROM OLD.customer_pickup_code
  OR NEW.customer_code_is_birth_date IS DISTINCT FROM OLD.customer_code_is_birth_date
  OR NEW.store_delivery IS DISTINCT FROM OLD.store_delivery OR NEW.fulfillment_type IS DISTINCT FROM OLD.fulfillment_type
  OR NEW.delivery_address IS DISTINCT FROM OLD.delivery_address OR NEW.delivery_latitude IS DISTINCT FROM OLD.delivery_latitude
  OR NEW.delivery_longitude IS DISTINCT FROM OLD.delivery_longitude OR NEW.delivery_street IS DISTINCT FROM OLD.delivery_street
  OR NEW.delivery_number IS DISTINCT FROM OLD.delivery_number OR NEW.delivery_complement IS DISTINCT FROM OLD.delivery_complement
  OR NEW.delivery_neighborhood IS DISTINCT FROM OLD.delivery_neighborhood OR NEW.delivery_postal_code IS DISTINCT FROM OLD.delivery_postal_code
  OR NEW.delivery_city IS DISTINCT FROM OLD.delivery_city OR NEW.delivery_state IS DISTINCT FROM OLD.delivery_state
 ) THEN RAISE EXCEPTION 'Identidade, atribuição e destino do pedido só podem mudar pelo servidor' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.ce_guard_order_identity() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER a0_guard_order_identity BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION private.ce_guard_order_identity();
NOTIFY pgrst,'reload schema';

CREATE OR REPLACE FUNCTION public.validate_coupon(p_code text, p_user_id uuid, p_order_value numeric DEFAULT 0, p_company_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_coupon   RECORD;
  v_usos     INTEGER;
  v_discount NUMERIC;
BEGIN
 PERFORM private.ce_assert_user_access(p_user_id);
  SELECT * INTO v_coupon FROM public.coupons
   WHERE UPPER(code) = UPPER(BTRIM(p_code)) LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom inexistente');
  END IF;

  IF COALESCE(v_coupon.is_active, true) = false THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom inativo');
  END IF;

  IF v_coupon.start_date IS NOT NULL AND v_coupon.start_date > NOW() THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom ainda nao esta valido');
  END IF;

  IF v_coupon.end_date IS NOT NULL AND v_coupon.end_date < NOW() THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom expirado');
  END IF;

  -- Cupom de loja especifica nao vale em outra loja.
  IF v_coupon.company_id IS NOT NULL
     AND p_company_id IS NOT NULL
     AND v_coupon.company_id <> p_company_id THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom nao valido para esta loja');
  END IF;

  IF COALESCE(v_coupon.min_order_value, 0) > 0 AND p_order_value < v_coupon.min_order_value THEN
    RETURN jsonb_build_object('valid', false,
      'reason', 'Pedido minimo de R$ ' || TO_CHAR(v_coupon.min_order_value, 'FM999999990.00'));
  END IF;

  -- Limite global de usos.
  IF v_coupon.max_uses IS NOT NULL
     AND COALESCE(v_coupon.usage_count, 0) >= v_coupon.max_uses THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom atingiu o limite de uso');
  END IF;

  -- Limite por usuario.
  SELECT COUNT(*) INTO v_usos
    FROM public.coupon_usages
   WHERE coupon_id = v_coupon.id AND user_id = p_user_id;

  IF v_usos >= COALESCE(v_coupon.uses_per_user, 1) THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Voce ja utilizou este cupom');
  END IF;

  v_discount := CASE
    WHEN v_coupon.discount_type = 'percent'
      THEN ROUND(p_order_value * (v_coupon.discount_value / 100.0), 2)
    ELSE LEAST(v_coupon.discount_value, p_order_value)
  END;

  -- Teto de desconto, quando configurado.
  IF v_coupon.max_discount_value IS NOT NULL THEN
    v_discount := LEAST(v_discount, v_coupon.max_discount_value);
  END IF;

  -- Desconto nunca supera o subtotal.
  v_discount := LEAST(GREATEST(v_discount, 0), p_order_value);

  RETURN jsonb_build_object(
    'valid', true, 'coupon_id', v_coupon.id,
    'discount', v_discount, 'discount_type', v_coupon.discount_type
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION private.ce_set_customer_order_code()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    NEW.customer_code_is_birth_date := true;
    NEW.pickup_code := NULL;
    NEW.delivery_code := NULL;
    NEW.customer_pickup_code := NULL;
    INSERT INTO private.ce_customer_order_codes(order_id,code) VALUES (NEW.id,lpad((((('x'||encode(extensions.gen_random_bytes(4),'hex'))::bit(32)::bigint)%10000))::text,4,'0'));
  END IF;
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.confirm_customer_pickup(p_order_id uuid, p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_order public.orders%rowtype; v_owner uuid;
begin
  if not private.ce_code_attempt('customer_pickup:'||p_order_id::text) then return false; end if;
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
$function$
;


DO $$ DECLARE r record; a boolean; s boolean; BEGIN
 FOR r IN SELECT p.oid,p.oid::regprocedure sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prosecdef LOOP
 a:=has_function_privilege('authenticated',r.oid,'EXECUTE'); s:=has_function_privilege('service_role',r.oid,'EXECUTE');
 EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC,anon',r.sig);
 IF a THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',r.sig); END IF;
 IF s THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',r.sig); END IF;
 END LOOP; END $$;
NOTIFY pgrst,'reload schema';
