-- Cidade Express / 12 Nov 2026
-- Recebimento na conta principal; não cria split, não migra saldos antigos.
-- Esta migração NÃO altera o saldo da AbacatePay e NÃO faz PIX de saída.

UPDATE public.platform_settings
SET minimum_courier_withdrawal=50.00, minimum_company_withdrawal=100.00,
    updated_at=now()
WHERE minimum_courier_withdrawal IS DISTINCT FROM 50.00
   OR minimum_company_withdrawal IS DISTINCT FROM 100.00;

CREATE OR REPLACE FUNCTION private.ce_withdrawal_document_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_role text; v_document text; v_key text;
BEGIN
 IF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status='processing' THEN
  RAISE EXCEPTION 'O saque precisa ser aprovado pela administração antes de ser enviado.' USING ERRCODE='23514';
 END IF;
 IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('approved','processing')) THEN
  SELECT u.user_type INTO v_role FROM public.users u WHERE u.id=NEW.user_id;
  v_key:=regexp_replace(coalesce(NEW.pix_key,''),'[^0-9]','','g');
  IF v_role='courier' THEN
   SELECT regexp_replace(coalesce(c.cpf,u.cpf,''),'[^0-9]','','g') INTO v_document
   FROM public.couriers c JOIN public.users u ON u.id=c.user_id WHERE c.user_id=NEW.user_id;
   IF NEW.pix_key_type IS DISTINCT FROM 'cpf' OR length(v_key)<>11 OR v_key IS DISTINCT FROM v_document THEN
    RAISE EXCEPTION 'Entregador: saque exclusivamente para chave CPF do titular cadastrado' USING ERRCODE='23514';
   END IF;
   IF NEW.amount<50 THEN RAISE EXCEPTION 'Saque mínimo de entregador é R$ 50,00'; END IF;
  ELSIF v_role='company' THEN
   SELECT regexp_replace(coalesce(c.cnpj,''),'[^0-9]','','g') INTO v_document
   FROM public.companies c WHERE c.owner_id=NEW.user_id ORDER BY c.created_at LIMIT 1;
   IF NEW.pix_key_type IS DISTINCT FROM 'cnpj' OR length(v_key)<>14 OR v_key IS DISTINCT FROM v_document THEN
    RAISE EXCEPTION 'Loja: saque exclusivamente para chave CNPJ do titular cadastrado' USING ERRCODE='23514';
   END IF;
   IF NEW.amount<100 THEN RAISE EXCEPTION 'Saque mínimo de loja é R$ 100,00'; END IF;
  ELSE
   RAISE EXCEPTION 'Perfil sem autorização para saque' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS ce_withdrawal_document_guard ON public.withdrawals;
CREATE TRIGGER ce_withdrawal_document_guard BEFORE INSERT OR UPDATE OF status,pix_key,pix_key_type,amount,user_id
ON public.withdrawals FOR EACH ROW EXECUTE FUNCTION private.ce_withdrawal_document_guard();
REVOKE ALL ON FUNCTION private.ce_withdrawal_document_guard() FROM PUBLIC,anon,authenticated;

-- Confirmar crédito da loja somente após pedido concluído, pagamento efetivo,
-- ausência de bloqueios e comprovante de entrega (pedidos com motofrete).
CREATE OR REPLACE FUNCTION private.ce_credit_central_store_on_delivery()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE q public.ce_abacate_commission_quotes%ROWTYPE; v_owner uuid; v_wallet uuid; v_tx uuid;
BEGIN
 IF NEW.status IS DISTINCT FROM 'delivered' OR OLD.status IS NOT DISTINCT FROM NEW.status
    OR NEW.payment_status IS DISTINCT FROM 'paid' THEN RETURN NEW; END IF;
 SELECT * INTO q FROM public.ce_abacate_commission_quotes WHERE order_id=NEW.id
   AND quote_version='centralized-no-split-v1';
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM private.ce_financial_holds h WHERE h.order_id=NEW.id AND h.case_status IN ('OPEN','UNDER_REVIEW','REJECTED'))
 THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.payment_refunds pr JOIN public.payments p ON p.id=pr.payment_id
 WHERE p.order_id=NEW.id AND pr.status::text NOT IN ('CANCELLED','FAILED')) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=NEW.id
 AND p.gateway='abacatepay' AND p.status='confirmed' AND p.provider_environment::text='production'
 AND round(p.amount*100)::bigint=q.amount_cents) THEN RETURN NEW; END IF;
 IF NEW.fulfillment_type='delivery' AND NOT EXISTS(SELECT 1 FROM public.deliveries d
 WHERE d.order_id=NEW.id AND d.status='delivered' AND d.pickup_code_verified AND d.delivery_code_verified)
 THEN RETURN NEW; END IF;
 SELECT c.owner_id INTO v_owner FROM public.companies c WHERE c.id=NEW.company_id;
 IF v_owner IS NULL OR q.store_net_cents<=0 THEN RETURN NEW; END IF;
 v_wallet:=public.ensure_wallet(v_owner);
 INSERT INTO public.wallet_transactions(wallet_id,type,amount,description,order_id,status,external_reference)
 VALUES(v_wallet,'credit',q.store_net_cents::numeric/100,'Venda líquida centralizada — Pedido #'||left(NEW.id::text,8),NEW.id,
 'completed','order:'||NEW.id::text||':company')
 ON CONFLICT (external_reference) WHERE external_reference IS NOT NULL DO NOTHING RETURNING id INTO v_tx;
 IF v_tx IS NOT NULL THEN
  UPDATE public.wallets SET balance=balance+q.store_net_cents::numeric/100,updated_at=now() WHERE id=v_wallet;
  INSERT INTO private.ce_financial_audit_events(order_id,operation_kind,operation_key,actor_type,source_type,destination_type,amount_cents,provider,event_data)
  VALUES(NEW.id,'CENTRAL_STORE_WALLET_CREDIT','central-store:'||NEW.id::text,'system','abacatepay_main','store_internal_wallet',q.store_net_cents,'abacatepay',
    jsonb_build_object('gross_cents',q.product_cents,'commission_cents',q.commission_cents,'quote_version',q.quote_version))
  ON CONFLICT(operation_key) DO NOTHING;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS zz_ce_central_store_wallet_credit ON public.orders;
CREATE TRIGGER zz_ce_central_store_wallet_credit AFTER UPDATE OF status ON public.orders
FOR EACH ROW EXECUTE FUNCTION private.ce_credit_central_store_on_delivery();
REVOKE ALL ON FUNCTION private.ce_credit_central_store_on_delivery() FROM PUBLIC,anon,authenticated;

-- Consulta privada para loja/entregador: bruto, comissão, líquido, cobrança e taxa.
CREATE OR REPLACE FUNCTION public.ce_my_central_wallet_summary()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_uid uuid:=auth.uid(); v_type text; v_gross bigint:=0; v_commission bigint:=0;
v_net bigint:=0; v_delivery bigint:=0; v_surcharge bigint:=0; v_count integer:=0; v_balance numeric:=0;
BEGIN
 IF v_uid IS NULL THEN RAISE EXCEPTION 'Autenticação obrigatória' USING ERRCODE='42501'; END IF;
 SELECT u.user_type INTO v_type FROM public.users u WHERE u.id=v_uid;
 SELECT coalesce(w.balance,0) INTO v_balance FROM public.wallets w WHERE w.user_id=v_uid;
 IF v_type='company' THEN
  SELECT coalesce(sum(q.product_cents),0)::bigint,coalesce(sum(q.commission_cents),0)::bigint,
  coalesce(sum(q.store_net_cents),0)::bigint,coalesce(sum(q.processing_surcharge_cents),0)::bigint,count(*)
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
 RETURN jsonb_build_object('account_type',v_type,'balance',coalesce(v_balance,0),
  'gross_cents',v_gross,'commission_cents',v_commission,'net_earned_cents',v_net,
  'courier_delivery_cents',v_delivery,'processing_surcharge_cents',v_surcharge,
  'completed_order_count',v_count,'provider_fee_actual_confirmed',false,
  'note','Valores de operações centralizadas concluídas. Taxa apresentada é o acréscimo de processamento; tarifa efetiva do provedor depende de conciliação externa.');
END; $$;
REVOKE ALL ON FUNCTION public.ce_my_central_wallet_summary() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_my_central_wallet_summary() TO authenticated;

-- Nenhuma dessas funções pode ser chamada pelo navegador ou usuário comum.
CREATE OR REPLACE FUNCTION public.ce_claim_central_withdrawal(p_withdrawal_id uuid,p_admin_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_w public.withdrawals%rowtype;v_balance numeric;v_new_tx uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_admin_id AND user_type='admin') THEN
 RAISE EXCEPTION 'Administrador não autorizado' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_w FROM public.withdrawals WHERE id=p_withdrawal_id FOR UPDATE;
 IF NOT FOUND OR v_w.status<>'approved' OR v_w.processed_by IS DISTINCT FROM p_admin_id THEN
 RAISE EXCEPTION 'Saque não está aprovado pelo administrador responsável'; END IF;
 IF v_w.pix_key_type NOT IN ('cpf','cnpj') THEN RAISE EXCEPTION 'Tipo de chave PIX não autorizado'; END IF;
 SELECT balance INTO v_balance FROM public.wallets WHERE id=v_w.wallet_id AND user_id=v_w.user_id FOR UPDATE;
 IF NOT FOUND OR v_balance<v_w.amount THEN RAISE EXCEPTION 'Saldo interno insuficiente'; END IF;
 UPDATE public.wallets SET balance=balance-v_w.amount,updated_at=now() WHERE id=v_w.wallet_id;
 INSERT INTO public.wallet_transactions(wallet_id,type,amount,description,status,external_reference)
 VALUES(v_w.wallet_id,'debit',v_w.amount,'Reserva de saque #'||left(v_w.id::text,8),'completed',
 'withdrawal:central:'||v_w.id::text) ON CONFLICT (external_reference) WHERE external_reference IS NOT NULL DO NOTHING
 RETURNING id INTO v_new_tx;
 IF v_new_tx IS NULL THEN RAISE EXCEPTION 'Reserva duplicada; operação cancelada'; END IF;
 UPDATE public.withdrawals SET status='processing',provider_status='PREPARING',processed_at=now(),updated_at=now()
 WHERE id=v_w.id;
 RETURN jsonb_build_object('id',v_w.id,'amount_cents',round(v_w.amount*100)::bigint,
  'pix_type',upper(v_w.pix_key_type),'pix_key',regexp_replace(v_w.pix_key,'[^0-9]','','g'),
  'external_id','ce-central-withdraw-'||v_w.id::text);
END; $$;
REVOKE ALL ON FUNCTION public.ce_claim_central_withdrawal(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ce_claim_central_withdrawal(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.ce_refund_failed_central_withdrawal(p_withdrawal_id uuid,p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_w public.withdrawals%rowtype;v_id uuid;
BEGIN
 SELECT * INTO v_w FROM public.withdrawals WHERE id=p_withdrawal_id FOR UPDATE;
 IF NOT FOUND OR v_w.status<>'processing' OR v_w.provider_status<>'FAILED' THEN RETURN false; END IF;
 SELECT id INTO v_id FROM public.wallet_transactions WHERE external_reference='withdrawal:central:'||p_withdrawal_id::text;
 IF v_id IS NULL THEN RETURN false; END IF;
 INSERT INTO public.wallet_transactions(wallet_id,type,amount,description,status,external_reference)
 VALUES(v_w.wallet_id,'credit',v_w.amount,'Estorno de saque falho #'||left(v_w.id::text,8),'completed',
 'withdrawal:central:refund:'||v_w.id::text)
 ON CONFLICT(external_reference) WHERE external_reference IS NOT NULL DO NOTHING RETURNING id INTO v_id;
 IF v_id IS NULL THEN RETURN false; END IF;
 UPDATE public.wallets SET balance=balance+v_w.amount,updated_at=now() WHERE id=v_w.wallet_id;
 UPDATE public.withdrawals SET status='failed',failure_reason=left(coalesce(p_reason,'Pix recusado'),300),updated_at=now() WHERE id=v_w.id;
 RETURN true;
END;$$;
REVOKE ALL ON FUNCTION public.ce_refund_failed_central_withdrawal(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ce_refund_failed_central_withdrawal(uuid,text) TO service_role;
