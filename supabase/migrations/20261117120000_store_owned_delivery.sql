-- The delivery mode is fixed at checkout. Existing orders retain their original flow.
ALTER TABLE public.orders ADD COLUMN store_delivery boolean NOT NULL DEFAULT false;
GRANT SELECT (store_delivery) ON public.orders TO authenticated;

CREATE TABLE private.ce_store_delivery_settings (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false
);

CREATE TABLE private.ce_store_drivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  active boolean NOT NULL DEFAULT true
);
CREATE INDEX ce_store_drivers_company_idx ON private.ce_store_drivers(company_id, active);

CREATE TABLE private.ce_store_deliveries (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL,
  driver_name text NOT NULL,
  dispatched_by uuid NOT NULL,
  dispatched_at timestamptz NOT NULL DEFAULT now(),
  verified_by uuid,
  verified_at timestamptz,
  failed_attempts integer NOT NULL DEFAULT 0,
  attempt_window_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.ce_store_delivery_settings, private.ce_store_drivers, private.ce_store_deliveries
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ce_store_drivers(p_company uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE can_configure boolean := public.ce_store_can(p_company, 'settings.manage');
BEGIN
  IF NOT can_configure AND NOT public.ce_store_can(p_company, 'orders.manage') THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((SELECT enabled FROM private.ce_store_delivery_settings WHERE company_id = p_company), false),
    'drivers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active) ORDER BY name, id)
      FROM private.ce_store_drivers WHERE company_id = p_company AND (active OR can_configure)), '[]'::jsonb)
  );
END;
$$;

CREATE FUNCTION public.ce_configure_store_delivery(
  p_company uuid, p_enabled boolean DEFAULT NULL, p_driver uuid DEFAULT NULL,
  p_name text DEFAULT NULL, p_active boolean DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.ce_store_can(p_company, 'settings.manage') THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.companies WHERE id = p_company FOR UPDATE;
  IF p_enabled IS NOT NULL THEN
    IF p_enabled AND NOT EXISTS (SELECT 1 FROM private.ce_store_drivers WHERE company_id = p_company AND active) THEN
      RAISE EXCEPTION 'Cadastre pelo menos um entregador ativo antes de habilitar a entrega própria';
    END IF;
    INSERT INTO private.ce_store_delivery_settings (company_id, enabled) VALUES (p_company, p_enabled)
    ON CONFLICT (company_id) DO UPDATE SET enabled = excluded.enabled;
  ELSIF p_driver IS NULL AND p_name IS NOT NULL THEN
    INSERT INTO private.ce_store_drivers (company_id, name) VALUES (p_company, btrim(p_name));
  ELSIF p_driver IS NOT NULL AND p_active IS NOT NULL THEN
    UPDATE private.ce_store_drivers SET active = p_active WHERE company_id = p_company AND id = p_driver;
    IF NOT FOUND THEN RAISE EXCEPTION 'Entregador da loja não encontrado'; END IF;
    IF NOT p_active AND NOT EXISTS (SELECT 1 FROM private.ce_store_drivers WHERE company_id = p_company AND active)
      AND (EXISTS (SELECT 1 FROM private.ce_store_delivery_settings WHERE company_id = p_company AND enabled)
        OR EXISTS (SELECT 1 FROM public.orders WHERE company_id = p_company AND store_delivery
          AND status IN ('pending','paid','accepted_by_store','preparing','ready'))) THEN
      RAISE EXCEPTION 'Mantenha um entregador ativo enquanto a entrega própria estiver habilitada ou houver pedidos para despachar';
    END IF;
  ELSE
    RAISE EXCEPTION 'Configuração inválida';
  END IF;
  RETURN public.ce_store_drivers(p_company);
END;
$$;

CREATE FUNCTION private.ce_guard_store_delivery_mode()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.fulfillment_type, 'delivery') = 'delivery' THEN
      PERFORM 1 FROM public.companies WHERE id = NEW.company_id FOR KEY SHARE;
    END IF;
    NEW.store_delivery := coalesce(NEW.fulfillment_type, 'delivery') = 'delivery'
      AND coalesce((SELECT enabled FROM private.ce_store_delivery_settings WHERE company_id = NEW.company_id), false);
  ELSIF NEW.store_delivery IS DISTINCT FROM OLD.store_delivery
     OR (OLD.store_delivery AND (NEW.company_id IS DISTINCT FROM OLD.company_id
          OR NEW.fulfillment_type IS DISTINCT FROM OLD.fulfillment_type)) THEN
    RAISE EXCEPTION 'A modalidade de entrega de um pedido é definida na compra';
  END IF;

  IF NEW.store_delivery THEN
    IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.delivery_code IS DISTINCT FROM OLD.delivery_code THEN
      RAISE EXCEPTION 'O código de entrega só muda ao registrar saída ou conclusão';
    END IF;
    IF NEW.courier_id IS NOT NULL OR NEW.status IN ('waiting_courier', 'on_delivery') THEN
      RAISE EXCEPTION 'Este pedido usa a equipe de entrega da loja';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.status IN ('picked_up', 'delivered') THEN
      RAISE EXCEPTION 'O pedido precisa passar pelo fluxo de entrega da loja';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ce_guard_store_delivery_mode
BEFORE INSERT OR UPDATE ON public.orders
FOR EACH ROW EXECUTE FUNCTION private.ce_guard_store_delivery_mode();

CREATE FUNCTION public.ce_start_store_delivery(p_order_id uuid, p_driver uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
    delivery_code = lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0')
  WHERE id = o.id;
  INSERT INTO public.notifications(user_id, title, message, type, data)
  VALUES (o.client_id, 'Saiu para entrega', 'Seu pedido saiu com a equipe da loja.',
    'order_on_delivery', jsonb_build_object('orderId', o.id));
END;
$$;

CREATE FUNCTION public.ce_confirm_store_delivery(p_order_id uuid, p_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
$$;

REVOKE ALL ON FUNCTION private.ce_guard_store_delivery_mode() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ce_store_drivers(uuid), public.ce_configure_store_delivery(uuid, boolean, uuid, text, boolean),
  public.ce_start_store_delivery(uuid, uuid), public.ce_confirm_store_delivery(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ce_store_drivers(uuid), public.ce_configure_store_delivery(uuid, boolean, uuid, text, boolean),
  public.ce_start_store_delivery(uuid, uuid), public.ce_confirm_store_delivery(uuid, text) TO authenticated;


create or replace function private.guard_delivery_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is not distinct from old.status or new.fulfillment_type = 'service' then return new; end if;
  if new.fulfillment_type = 'pickup' then
    if new.status in ('waiting_courier','on_delivery','picked_up') then
      raise exception 'Retirada no local não usa fluxo de entregador';
    end if;
    if new.status = 'delivered' and new.customer_pickup_verified_at is null then
      raise exception 'Retirada precisa ser confirmada com o código do cliente';
    end if;
    return new;
  end if;
  IF new.store_delivery THEN
    IF new.status = 'picked_up' AND (old.status NOT IN ('preparing','ready') OR NOT EXISTS (
      SELECT 1 FROM private.ce_store_deliveries WHERE order_id = new.id
    )) THEN RAISE EXCEPTION 'Selecione o entregador da loja antes de sair para entrega'; END IF;
    IF new.status = 'delivered' AND (old.status <> 'picked_up' OR NOT EXISTS (
      SELECT 1 FROM private.ce_store_deliveries WHERE order_id = new.id AND verified_at IS NOT NULL
    )) THEN RAISE EXCEPTION 'Confirme a entrega com o código do cliente'; END IF;
    IF old.status = 'picked_up' AND new.status NOT IN ('delivered','cancelled') THEN
      RAISE EXCEPTION 'O pedido já saiu para entrega';
    END IF;
    IF old.status = 'delivered' AND new.status <> 'cancelled' THEN
      RAISE EXCEPTION 'O pedido já foi entregue';
    END IF;
    RETURN new;
  END IF;
  if new.status = 'picked_up' and not exists (
    select 1 from public.deliveries where order_id = new.id and pickup_code_verified = true
  ) then raise exception 'Coleta precisa ser confirmada pela loja'; end if;
  if new.status = 'delivered' and not exists (
    select 1 from public.deliveries where order_id = new.id and pickup_code_verified = true and delivery_code_verified = true
  ) then raise exception 'Entrega precisa ser confirmada com o código do cliente'; end if;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION private.ce_credit_central_store_on_delivery()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
DECLARE q public.ce_abacate_commission_quotes%rowtype;v_owner uuid;v_wallet uuid;v_tx uuid; v_store_cents bigint;
BEGIN
 IF NEW.status IS DISTINCT FROM 'delivered' OR OLD.status IS NOT DISTINCT FROM NEW.status OR NEW.payment_status IS DISTINCT FROM 'paid' THEN RETURN NEW; END IF;
 SELECT * INTO q FROM public.ce_abacate_commission_quotes
 WHERE order_id=NEW.id AND quote_version='centralized-no-split-v1';
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM private.ce_financial_holds h WHERE h.order_id=NEW.id AND h.case_status IN ('OPEN','UNDER_REVIEW','REJECTED')) THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.payment_refunds pr JOIN public.payments p ON p.id=pr.payment_id
 WHERE p.order_id=NEW.id AND pr.status::text NOT IN ('CANCELLED','FAILED')) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=NEW.id AND p.gateway='abacatepay'
 AND p.status='confirmed' AND p.provider_environment::text='production'
 AND round(p.amount*100)::bigint=q.amount_cents) THEN RETURN NEW; END IF;
 IF NEW.store_delivery AND NOT EXISTS (SELECT 1 FROM private.ce_store_deliveries d
 WHERE d.order_id=NEW.id AND d.verified_at IS NOT NULL) THEN RETURN NEW; END IF;
 IF NEW.fulfillment_type='delivery' AND NOT NEW.store_delivery AND NOT EXISTS(SELECT 1 FROM public.deliveries d WHERE d.order_id=NEW.id
 AND d.status='delivered' AND d.pickup_code_verified AND d.delivery_code_verified) THEN RETURN NEW; END IF;
 v_store_cents := q.store_net_cents + CASE WHEN NEW.store_delivery THEN q.delivery_cents ELSE 0 END;
 SELECT owner_id INTO v_owner FROM public.companies WHERE id=NEW.company_id;
 IF v_owner IS NULL OR v_store_cents<=0 THEN RETURN NEW; END IF;
 v_wallet:=public.ensure_wallet(v_owner);
 INSERT INTO public.wallet_transactions(wallet_id,type,amount,description,order_id,status,external_reference)
 VALUES(v_wallet,'credit',v_store_cents::numeric/100,'Venda líquida centralizada — Pedido #'||left(NEW.id::text,8),
 NEW.id,'completed','order:'||NEW.id::text||':company')
 ON CONFLICT(external_reference) WHERE external_reference IS NOT NULL DO NOTHING RETURNING id INTO v_tx;
 IF v_tx IS NOT NULL THEN
 UPDATE public.wallets SET balance=balance+v_store_cents::numeric/100,updated_at=now() WHERE id=v_wallet;
 INSERT INTO private.ce_financial_audit_events(order_id,operation_kind,operation_key,actor_type,source_type,destination_type,amount_cents,provider,event_data)
 VALUES(NEW.id,'CENTRAL_STORE_WALLET_CREDIT','central-store:'||NEW.id::text,'system','abacatepay_main','store_internal_wallet',
 v_store_cents,'abacatepay',jsonb_build_object('gross_cents',q.product_cents,'commission_cents',q.commission_cents))
 ON CONFLICT(operation_key) DO NOTHING;
 END IF;
 RETURN NEW;
END;$function$;

CREATE OR REPLACE FUNCTION public.ce_my_central_wallet_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
DECLARE v_uid uuid:=auth.uid();v_type text;v_gross bigint:=0;v_commission bigint:=0;
v_net bigint:=0;v_delivery bigint:=0;v_surcharge bigint:=0;v_count integer:=0;v_balance numeric:=0;
BEGIN
 IF v_uid IS NULL THEN RAISE EXCEPTION 'Autenticação necessária' USING ERRCODE='42501'; END IF;
 SELECT user_type INTO v_type FROM public.users WHERE id=v_uid;
 SELECT coalesce(balance,0) INTO v_balance FROM public.wallets WHERE user_id=v_uid;
 IF v_type='company' THEN
 SELECT coalesce(sum(q.product_cents),0)::bigint,coalesce(sum(q.commission_cents),0)::bigint,
 coalesce(sum(round(wt.amount * 100)::bigint),0)::bigint,coalesce(sum(q.processing_surcharge_cents),0)::bigint,count(*)
 INTO v_gross,v_commission,v_net,v_surcharge,v_count
 FROM public.ce_abacate_commission_quotes q JOIN public.orders o ON o.id=q.order_id
 JOIN public.companies c ON c.id=o.company_id
 JOIN public.wallet_transactions wt ON wt.external_reference='order:'||o.id::text||':company'
 WHERE c.owner_id=v_uid AND q.quote_version='centralized-no-split-v1';
 ELSIF v_type='courier' THEN
 SELECT coalesce(sum(q.delivery_cents),0)::bigint,coalesce(sum(q.processing_surcharge_cents),0)::bigint,count(*)
 INTO v_delivery,v_surcharge,v_count
 FROM public.ce_abacate_commission_quotes q JOIN public.orders o ON o.id=q.order_id
 JOIN public.couriers c ON c.id=o.courier_id
 JOIN public.wallet_transactions wt ON wt.external_reference='order:'||o.id::text||':courier'
 WHERE c.user_id=v_uid AND q.quote_version='centralized-no-split-v1';
 v_gross:=v_delivery;v_net:=v_delivery;
 END IF;
 RETURN jsonb_build_object('account_type',v_type,'balance',coalesce(v_balance,0),'gross_cents',v_gross,
 'commission_cents',v_commission,'net_earned_cents',v_net,'courier_delivery_cents',v_delivery,
 'processing_surcharge_cents',v_surcharge,'completed_order_count',v_count,
 'provider_fee_actual_confirmed',false);
END;$function$;

CREATE OR REPLACE FUNCTION public.ce_centralized_admin_revenue_summary()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_user uuid:=auth.uid();v_result jsonb;
BEGIN
 IF v_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=v_user AND user_type='admin')
 THEN RAISE EXCEPTION 'Administrador necessário' USING ERRCODE='42501'; END IF;
 WITH paid_quotes AS (
  SELECT q.*,o.id AS confirmed_order_id,
    q.store_net_cents + CASE WHEN o.store_delivery THEN q.delivery_cents ELSE 0 END AS store_due,
    CASE WHEN o.store_delivery THEN 0 ELSE q.delivery_cents END AS courier_due
  FROM public.ce_abacate_commission_quotes q JOIN public.orders o ON o.id=q.order_id
  WHERE q.quote_version='centralized-no-split-v1'
  AND EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id=q.order_id
    AND p.gateway='abacatepay' AND p.provider_environment::text='production'
    AND p.status='confirmed' AND round(p.amount*100)::bigint=q.amount_cents)
  AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id=q.order_id
    AND p.status IN ('refunded','chargeback'))
 )
 SELECT jsonb_build_object(
   'order_count',count(*)::int,
   'charged_gross_cents',coalesce(sum(q.amount_cents),0)::bigint,
   'products_gross_cents',coalesce(sum(q.product_cents),0)::bigint,
   'delivery_gross_cents',coalesce(sum(q.delivery_cents),0)::bigint,
   'processing_surcharge_cents',coalesce(sum(q.processing_surcharge_cents),0)::bigint,
   'store_obligation_cents',coalesce(sum(q.store_due),0)::bigint,
   'courier_obligation_cents',coalesce(sum(q.courier_due),0)::bigint,
   'store_uncredited_cents',coalesce(sum(CASE WHEN NOT EXISTS (SELECT 1 FROM public.wallet_transactions wt WHERE wt.external_reference='order:'||q.confirmed_order_id::text||':company') THEN q.store_due ELSE 0 END),0)::bigint,
   'courier_uncredited_cents',coalesce(sum(CASE WHEN NOT EXISTS (SELECT 1 FROM public.wallet_transactions wt WHERE wt.external_reference='order:'||q.confirmed_order_id::text||':courier') THEN q.courier_due ELSE 0 END),0)::bigint,
   'platform_commission_cents',coalesce(sum(q.commission_cents),0)::bigint,
   'provider_fee_confirmed',false)
 INTO v_result FROM paid_quotes q;
 RETURN v_result;
END;$$;

CREATE OR REPLACE FUNCTION public.ce_admin_store_settlement_period(p_from date, p_to date, p_company_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND user_type='admin') THEN RAISE EXCEPTION 'Apenas administradores' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>366 THEN RAISE EXCEPTION 'Período inválido (máximo 366 dias)' USING ERRCODE='22023'; END IF;
 WITH paid AS (
 SELECT o.id,o.company_id,o.status,q.product_cents,
 CASE WHEN o.store_delivery THEN 0 ELSE q.delivery_cents END AS delivery_cents,
 q.commission_cents,
 q.store_net_cents + CASE WHEN o.store_delivery THEN q.delivery_cents ELSE 0 END AS store_net_cents,q.processing_surcharge_cents,q.amount_cents,
 EXISTS(SELECT 1 FROM public.wallet_transactions wt WHERE wt.external_reference='order:'||o.id::text||':company' AND wt.status='completed') store_credited
 FROM public.orders o JOIN public.ce_abacate_commission_quotes q ON q.order_id=o.id
 WHERE q.quote_version='centralized-no-split-v1'
 AND EXISTS (SELECT 1 FROM public.financial_ledger l WHERE l.order_id=o.id
  AND l.entry_type='PAYMENT_RECEIVED'
  AND l.created_at >=(p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
  AND l.created_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
 AND (p_company_id IS NULL OR o.company_id=p_company_id)
 AND EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=o.id AND p.status='confirmed' AND p.gateway='abacatepay' AND p.provider_environment::text='production' AND round(p.amount*100)::bigint=q.amount_cents)
 AND NOT EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=o.id AND p.status IN ('refunded','chargeback'))
 ), agg AS (
 SELECT company_id,count(*)::int paid_orders,sum(amount_cents)::bigint customer_charged_cents,
 sum(product_cents)::bigint products_gross_cents,sum(delivery_cents)::bigint courier_due_cents,
 sum(commission_cents)::bigint platform_commission_cents,sum(store_net_cents)::bigint store_due_cents,
 sum(processing_surcharge_cents)::bigint checkout_processing_cents,
 sum(CASE WHEN store_credited THEN store_net_cents ELSE 0 END)::bigint store_wallet_credited_cents,
 sum(CASE WHEN NOT store_credited THEN store_net_cents ELSE 0 END)::bigint store_not_yet_credited_cents
 FROM paid GROUP BY company_id
 ), data AS (
 SELECT c.id company_id,c.name company_name,c.owner_id,coalesce(round(w.balance*100)::bigint,0) as current_wallet_available_cents,a.*,
 coalesce((SELECT sum(round(w.amount*100)::bigint) FROM public.withdrawals w
  WHERE w.user_id=c.owner_id AND w.user_type='company' AND w.status='completed'
  AND w.requested_at >=(p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
  AND w.requested_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')),0)::bigint withdrawn_in_period_cents
 FROM agg a JOIN public.companies c ON c.id=a.company_id LEFT JOIN public.wallets w ON w.user_id=c.owner_id
 )
 SELECT jsonb_build_object('from',p_from,'to',p_to,'time_zone','America/Sao_Paulo',
  'companies',coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.company_name),'[]'::jsonb),
  'paid_orders',coalesce(sum(d.paid_orders),0)::bigint,
  'customer_charged_cents',coalesce(sum(d.customer_charged_cents),0)::bigint,
  'store_due_cents',coalesce(sum(d.store_due_cents),0)::bigint,
  'courier_due_cents',coalesce(sum(d.courier_due_cents),0)::bigint,
  'platform_commission_cents',coalesce(sum(d.platform_commission_cents),0)::bigint,
  'store_not_yet_credited_cents',coalesce(sum(d.store_not_yet_credited_cents),0)::bigint,
  'provider_fee_reconciled',false,
  'notice','Vendas confirmadas por data do pedido. Saques são movimentações separadas; não subtraia retiradas de outro período duas vezes.')
 INTO result FROM data d;
 RETURN result;
END;$function$;

create or replace function public.ce_workspace_data(p_scope text,p_section text,p_company uuid default null,p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;perm text;begin
 if p_scope is null or p_scope not in('store','platform') then raise exception 'Escopo inválido';end if;
 if p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'Página inválida';end if;
 if p_scope='store' then
 perm:=case p_section when 'products' then 'inventory.manage' when 'orders' then 'orders.manage' when 'payments' then 'payments.read' when 'settings' then 'settings.manage' else null end;
 if perm is null or not public.ce_store_can(p_company,perm) then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_section='products' then select coalesce(jsonb_agg(x),'[]') into result from(select id,name,stock,is_available,price from public.products where company_id=p_company order by id limit 50 offset p_offset)x;
 elsif p_section='orders' then select coalesce(jsonb_agg(x),'[]') into result from(select id,status,total_price,created_at,delivery_address,fulfillment_type,store_delivery from public.orders where company_id=p_company order by created_at desc,id limit 50 offset p_offset)x;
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
        new.store_delivery and old.status = 'picked_up' and new.status = 'delivered'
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

CREATE OR REPLACE FUNCTION public.ce_initialize_order_pickup_code()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
 IF NOT NEW.store_delivery AND NEW.fulfillment_type='delivery' AND NEW.payment_status='paid'
   AND NEW.status IN ('paid','accepted_by_store','preparing','ready','waiting_courier','on_delivery')
   AND NEW.pickup_code IS NULL THEN
   NEW.pickup_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
 END IF;
 RETURN NEW;
END;$function$;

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
