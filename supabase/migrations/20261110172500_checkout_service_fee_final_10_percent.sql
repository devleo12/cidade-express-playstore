-- Regra de preço final: produtos + entrega + Taxa de serviço.
-- A Taxa de serviço é 10% do valor dos itens + entrega, em centavos.
-- Os custos dos processadores NÃO são acrescentados ao valor cobrado do consumidor.
CREATE OR REPLACE FUNCTION public.ce_preview_payment_fee(
  p_base_cents bigint, p_method text, p_installments integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
DECLARE v_fee bigint;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN jsonb_build_object('success',false,'message','Faça login para ver o valor final.');
  END IF;
  IF p_base_cents IS NULL OR p_base_cents < 100 OR p_base_cents > 1000000000
     OR p_method NOT IN ('PIX','CREDIT_CARD')
     OR p_installments IS NULL OR p_installments < 1 OR p_installments > 12
     OR (p_method = 'PIX' AND p_installments <> 1) THEN
    RETURN jsonb_build_object('success',false,'message','Dados do pagamento inválidos.');
  END IF;
  v_fee := round(p_base_cents::numeric * 0.10)::bigint;
  RETURN jsonb_build_object('success',true,'base_cents',p_base_cents,
    'fee_cents',v_fee,'total_cents',p_base_cents+v_fee);
END $fn$;
REVOKE ALL ON FUNCTION public.ce_preview_payment_fee(bigint,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_preview_payment_fee(bigint,text,integer) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.ce_quote_payment_fee(
  p_order_id uuid, p_method text, p_installments integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
DECLARE o public.orders%ROWTYPE; v_base bigint; v_fee bigint;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN jsonb_build_object('success',false,'message','Faça login para calcular o pagamento.');
  END IF;
  SELECT * INTO o FROM public.orders
  WHERE id=p_order_id AND client_id=(SELECT auth.uid());
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'message','Pedido não encontrado.');
  END IF;
  IF p_method NOT IN ('PIX','CREDIT_CARD') OR p_installments IS NULL
     OR p_installments < 1 OR p_installments > 12
     OR (p_method='PIX' AND p_installments<>1) THEN
    RETURN jsonb_build_object('success',false,'message','Forma de pagamento inválida.');
  END IF;
  v_base := round(o.total_price*100)::bigint;
  IF v_base<100 THEN
    RETURN jsonb_build_object('success',false,'message','Valor do pedido inválido.');
  END IF;
  v_fee := round(v_base::numeric * 0.10)::bigint;
  RETURN jsonb_build_object('success',true,'order_id',o.id,'method',p_method,
    'installments',p_installments,'base_cents',v_base,'fee_cents',v_fee,
    'total_cents',v_base+v_fee);
END $fn$;
REVOKE ALL ON FUNCTION public.ce_quote_payment_fee(uuid,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_quote_payment_fee(uuid,text,integer) TO authenticated,service_role;
