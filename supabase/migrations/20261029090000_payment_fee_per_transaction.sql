-- Valores públicos padrão ASAAS (não equivalem necessariamente ao contrato individual).
-- Centavos inteiros evitam arredondamentos e tarifação por item.
CREATE TABLE IF NOT EXISTS public.ce_payment_fee_rates (
 method text NOT NULL, min_installments int NOT NULL, max_installments int NOT NULL,
 fixed_cents int NOT NULL CHECK(fixed_cents>=0), percent_bps int NOT NULL CHECK(percent_bps>=0 AND percent_bps<10000),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (method,min_installments,max_installments),
 CONSTRAINT ce_fee_method CHECK (method IN ('PIX','CREDIT_CARD')),
 CONSTRAINT ce_fee_installments CHECK(min_installments>=1 AND max_installments>=min_installments)
);
ALTER TABLE public.ce_payment_fee_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ce_payment_fee_rates FROM PUBLIC,anon,authenticated;
INSERT INTO public.ce_payment_fee_rates(method,min_installments,max_installments,fixed_cents,percent_bps) VALUES
 ('PIX',1,1,199,0),('CREDIT_CARD',1,1,49,299),('CREDIT_CARD',2,6,49,349),
 ('CREDIT_CARD',7,12,49,399),('CREDIT_CARD',13,21,49,429)
ON CONFLICT (method,min_installments,max_installments) DO NOTHING;

CREATE OR REPLACE FUNCTION public.ce_quote_payment_fee(p_order_id uuid,p_method text,p_installments int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.orders%ROWTYPE; v_fixed int; v_bps int; v_base bigint; v_fee bigint; v_total bigint;
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN RETURN jsonb_build_object('success',false,'message','Faça login para calcular o pagamento.'); END IF;
 SELECT * INTO o FROM public.orders WHERE id=p_order_id AND client_id=(SELECT auth.uid());
 IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'message','Pedido não encontrado.'); END IF;
 IF p_installments IS NULL OR p_installments <1 OR p_installments>21 OR (p_method='PIX' AND p_installments<>1) THEN
  RETURN jsonb_build_object('success',false,'message','Quantidade de parcelas inválida.'); END IF;
 SELECT fixed_cents,percent_bps INTO v_fixed,v_bps FROM public.ce_payment_fee_rates
 WHERE method=p_method AND p_installments BETWEEN min_installments AND max_installments LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'message','Método de pagamento não disponível.'); END IF;
 v_base:=round(o.total_price*100)::bigint;
 IF v_base<=0 THEN RETURN jsonb_build_object('success',false,'message','Valor do pedido inválido.'); END IF;
 -- Gross-up: a tarifa percentual incide sobre o valor final, uma única vez por transação.
 v_total:=ceil((v_base+v_fixed)*10000.0/(10000-v_bps))::bigint;
 v_fee:=v_total-v_base;
 RETURN jsonb_build_object('success',true,'order_id',o.id,'method',p_method,'installments',p_installments,
  'base_cents',v_base,'fee_cents',v_fee,'total_cents',v_total,'fixed_cents',v_fixed,'percent_bps',v_bps,
  'message','Taxa da instituição de pagamento ASAAS calculada por transação.');
END $$;
REVOKE ALL ON FUNCTION public.ce_quote_payment_fee(uuid,text,int) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_quote_payment_fee(uuid,text,int) TO authenticated;

-- Simulação sem pedido criado: apenas informação, nunca autoriza cobrança ou repasse.
CREATE OR REPLACE FUNCTION public.ce_preview_payment_fee(p_base_cents bigint,p_method text,p_installments int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_fixed int;v_bps int;v_total bigint;
BEGIN
 IF (SELECT auth.uid()) IS NULL OR p_base_cents IS NULL OR p_base_cents < 100 OR p_base_cents>1000000000
 OR p_installments IS NULL OR p_installments<1 OR p_installments>21 OR (p_method='PIX' AND p_installments<>1)
 THEN RETURN jsonb_build_object('success',false,'message','Simulação indisponível.'); END IF;
 SELECT fixed_cents,percent_bps INTO v_fixed,v_bps FROM public.ce_payment_fee_rates
 WHERE method=p_method AND p_installments BETWEEN min_installments AND max_installments LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'message','Método não disponível.'); END IF;
 v_total:=ceil((p_base_cents+v_fixed)*10000.0/(10000-v_bps))::bigint;
 RETURN jsonb_build_object('success',true,'base_cents',p_base_cents,'fee_cents',v_total-p_base_cents,'total_cents',v_total);
END $$;
REVOKE ALL ON FUNCTION public.ce_preview_payment_fee(bigint,text,int) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_preview_payment_fee(bigint,text,int) TO authenticated;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS installment_count integer NOT NULL DEFAULT 1;
