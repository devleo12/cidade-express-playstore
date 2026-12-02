-- Complemento para implementação em ambiente limpo. Já aplicado na produção.
CREATE OR REPLACE FUNCTION private.ce_credit_central_courier_on_delivery()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE q public.ce_abacate_commission_quotes%rowtype;v_user uuid;v_wallet uuid;v_tx uuid;
BEGIN
 IF NEW.status IS DISTINCT FROM 'delivered' OR OLD.status IS NOT DISTINCT FROM NEW.status OR NEW.payment_status IS DISTINCT FROM 'paid' OR NEW.courier_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO q FROM public.ce_abacate_commission_quotes WHERE order_id=NEW.id AND quote_version='centralized-no-split-v1';
 IF NOT FOUND OR q.delivery_cents<=0 THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM private.ce_financial_holds h WHERE h.order_id=NEW.id AND h.case_status IN ('OPEN','UNDER_REVIEW','REJECTED')) THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.payment_refunds pr JOIN public.payments p ON p.id=pr.payment_id WHERE p.order_id=NEW.id AND pr.status::text NOT IN ('CANCELLED','FAILED')) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=NEW.id AND p.gateway='abacatepay' AND p.status='confirmed' AND p.provider_environment::text='production' AND round(p.amount*100)::bigint=q.amount_cents) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.deliveries d WHERE d.order_id=NEW.id AND d.courier_id=NEW.courier_id AND d.status='delivered' AND d.pickup_code_verified AND d.delivery_code_verified) THEN RETURN NEW; END IF;
 SELECT user_id INTO v_user FROM public.couriers WHERE id=NEW.courier_id;
 SELECT id INTO v_wallet FROM public.wallets WHERE user_id=v_user;
 IF v_wallet IS NULL THEN RAISE EXCEPTION 'Entregador sem carteira interna'; END IF;
 INSERT INTO public.wallet_transactions(wallet_id,type,amount,description,order_id,status,external_reference)
 VALUES(v_wallet,'credit',q.delivery_cents::numeric/100,'Frete líquido centralizado — Pedido #'||left(NEW.id::text,8),NEW.id,'completed','order:'||NEW.id::text||':courier')
 ON CONFLICT(external_reference) WHERE external_reference IS NOT NULL DO NOTHING RETURNING id INTO v_tx;
 IF v_tx IS NOT NULL THEN
 UPDATE public.wallets SET balance=balance+q.delivery_cents::numeric/100,updated_at=now() WHERE id=v_wallet;
 INSERT INTO private.ce_financial_audit_events(order_id,operation_kind,operation_key,actor_type,source_type,destination_type,amount_cents,provider,event_data)
 VALUES(NEW.id,'CENTRAL_COURIER_WALLET_CREDIT','central-courier:'||NEW.id::text,'system','abacatepay_main','courier_internal_wallet',q.delivery_cents,'abacatepay',jsonb_build_object('courier_id',NEW.courier_id)) ON CONFLICT(operation_key) DO NOTHING;
 END IF;
 RETURN NEW;
END;$$;
DROP TRIGGER IF EXISTS zz_ce_central_courier_wallet_credit ON public.orders;
CREATE TRIGGER zz_ce_central_courier_wallet_credit AFTER UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION private.ce_credit_central_courier_on_delivery();
REVOKE ALL ON FUNCTION private.ce_credit_central_courier_on_delivery() FROM PUBLIC,anon,authenticated;
