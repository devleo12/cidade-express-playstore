-- Checkout centralizado AbacatePay. A tarifa Pix exibida deve coincidir com o checkout efetivo.
CREATE OR REPLACE FUNCTION public.ce_quote_payment_fee(p_order_id uuid,p_method text,p_installments integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders%ROWTYPE;v_base bigint;v_fee bigint;
BEGIN
 IF auth.uid() IS NULL THEN RETURN jsonb_build_object('success',false,'message','Faça login para calcular o pagamento.'); END IF;
 SELECT * INTO o FROM public.orders WHERE id=p_order_id AND client_id=auth.uid();
 IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'message','Pedido não encontrado.'); END IF;
 IF p_method NOT IN ('PIX','CREDIT_CARD') OR p_installments IS NULL OR p_installments<1 OR p_installments>12 OR (p_method='PIX' AND p_installments<>1)
 THEN RETURN jsonb_build_object('success',false,'message','Forma de pagamento inválida.'); END IF;
 v_base:=round(o.total_price*100)::bigint;
 IF v_base<100 THEN RETURN jsonb_build_object('success',false,'message','Valor do pedido inválido.'); END IF;
 v_fee:=CASE WHEN p_method='PIX' THEN 80 ELSE round(v_base::numeric*0.10)::bigint END;
 RETURN jsonb_build_object('success',true,'order_id',o.id,'method',p_method,'installments',p_installments,
 'base_cents',v_base,'fee_cents',v_fee,'total_cents',v_base+v_fee,
 'processing_fee_policy',CASE WHEN p_method='PIX' THEN 'fixed_80c' ELSE 'card_10pct' END);
END;$$;
REVOKE EXECUTE ON FUNCTION public.ce_quote_payment_fee(uuid,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_quote_payment_fee(uuid,text,integer) TO authenticated;
