-- Requisição de saque: o valor solicitado é o DEBITO BRUTO da carteira.
-- Para lojas, a transferência Pix enviada à chave do titular é o total menos 80 centavos;
-- 80 centavos NÃO constituem receita da plataforma. Na liquidação, o gateway
-- pode cobrar outra tarifa: reconcilie no extrato (após 20 saídas/mês o preço público varia).
CREATE OR REPLACE FUNCTION public.ce_claim_central_withdrawal(p_withdrawal_id uuid,p_admin_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_w public.withdrawals%rowtype;v_balance numeric;v_new_tx uuid;v_fee bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_admin_id AND user_type='admin') THEN
  RAISE EXCEPTION 'Administrador não autorizado' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_w FROM public.withdrawals WHERE id=p_withdrawal_id FOR UPDATE;
 IF NOT FOUND OR v_w.status<>'approved' OR v_w.processed_by IS DISTINCT FROM p_admin_id THEN
  RAISE EXCEPTION 'Saque não aprovado pelo administrador responsável'; END IF;
 IF (v_w.user_type='courier' AND (v_w.pix_key_type<>'cpf' OR v_w.amount<50))
 OR (v_w.user_type='company' AND (v_w.amount<100 OR NOT EXISTS(
 SELECT 1 FROM public.companies c JOIN public.users u ON u.id=c.owner_id
 WHERE c.owner_id=v_w.user_id AND v_w.pix_key_type=c.registration_document_type
 AND regexp_replace(v_w.pix_key,'[^0-9]','','g')=
 regexp_replace(CASE WHEN c.registration_document_type='cpf' THEN u.cpf ELSE c.cnpj END,'[^0-9]','','g'))))
 THEN RAISE EXCEPTION 'Documento de Pix ou mínimo inválido'; END IF;
 SELECT balance INTO v_balance FROM public.wallets WHERE id=v_w.wallet_id AND user_id=v_w.user_id FOR UPDATE;
 IF NOT FOUND OR v_balance<v_w.amount THEN RAISE EXCEPTION 'Saldo interno insuficiente'; END IF;
 INSERT INTO public.wallet_transactions(wallet_id,type,amount,description,status,external_reference)
 VALUES(v_w.wallet_id,'debit',v_w.amount,'Reserva saque centralizado #'||left(v_w.id::text,8),'completed',
 'withdrawal:central:'||v_w.id::text)
 ON CONFLICT(external_reference) WHERE external_reference IS NOT NULL DO NOTHING RETURNING id INTO v_new_tx;
 IF v_new_tx IS NULL THEN RAISE EXCEPTION 'Saque já reservado'; END IF;
 UPDATE public.wallets SET balance=balance-v_w.amount,updated_at=now() WHERE id=v_w.wallet_id;
 v_fee:=CASE WHEN v_w.user_type='company' THEN 80 ELSE 0 END;
 UPDATE public.withdrawals SET status='processing',provider_status='PREPARING',processed_at=now(),
 identity_snapshot=identity_snapshot||jsonb_build_object('bank_transfer_charge_cents',v_fee,
 'transfer_amount_cents',round(v_w.amount*100)::bigint-v_fee) WHERE id=v_w.id;
 RETURN jsonb_build_object('id',v_w.id,'amount_cents',round(v_w.amount*100)::bigint-v_fee,
 'gross_debit_cents',round(v_w.amount*100)::bigint,'fee_cents',v_fee,
 'pix_type',upper(v_w.pix_key_type),'pix_key',regexp_replace(v_w.pix_key,'[^0-9]','','g'),
 'external_id','ce-central-withdraw-'||v_w.id::text);
END;$$;
REVOKE ALL ON FUNCTION public.ce_claim_central_withdrawal(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ce_claim_central_withdrawal(uuid,uuid) TO service_role;
