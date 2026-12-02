-- Criar tabela de cupons
CREATE TABLE IF NOT EXISTS public.coupons (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value NUMERIC NOT NULL,
  min_order_value NUMERIC DEFAULT 0,
  expires_at TIMESTAMP WITH TIME ZONE,
  active BOOLEAN DEFAULT true,
  usage_limit INTEGER,
  usage_count INTEGER DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Habilitar RLS
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;

-- Políticas para cupons
CREATE POLICY "coupons_select" ON public.coupons
FOR SELECT TO authenticated USING (true);

CREATE POLICY "coupons_insert" ON public.coupons
FOR INSERT TO authenticated WITH CHECK (true);

CREATE POLICY "coupons_update" ON public.coupons
FOR UPDATE TO authenticated USING (true);

CREATE POLICY "coupons_delete" ON public.coupons
FOR DELETE TO authenticated USING (true);

-- Adicionar campos de desconto na tabela orders
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS coupon_id UUID REFERENCES public.coupons(id);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount_amount NUMERIC DEFAULT 0;

-- Criar função para validar e aplicar cupom
CREATE OR REPLACE FUNCTION public.apply_coupon(p_code TEXT, p_order_value NUMERIC)
RETURNS TABLE(
  valid BOOLEAN,
  discount_amount NUMERIC,
  coupon_id UUID,
  message TEXT
) AS $$
DECLARE
  v_coupon RECORD;
  v_discount NUMERIC := 0;
BEGIN
  -- Buscar cupom
  SELECT * INTO v_coupon
  FROM public.coupons
  WHERE code = p_code AND active = true;

  -- Verificar se cupom existe
  IF v_coupon IS NULL THEN
    RETURN QUERY SELECT false, 0::NUMERIC, NULL::UUID, 'Cupom inválido';
    RETURN;
  END IF;

  -- Verificar se está ativo
  IF NOT v_coupon.active THEN
    RETURN QUERY SELECT false, 0::NUMERIC, NULL::UUID, 'Cupom inativo';
    RETURN;
  END IF;

  -- Verificar data de expiração
  IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at < NOW() THEN
    RETURN QUERY SELECT false, 0::NUMERIC, NULL::UUID, 'Cupom expirado';
    RETURN;
  END IF;

  -- Verificar limite de uso
  IF v_coupon.usage_limit IS NOT NULL AND v_coupon.usage_count >= v_coupon.usage_limit THEN
    RETURN QUERY SELECT false, 0::NUMERIC, NULL::UUID, 'Cupom atingiu limite de uso';
    RETURN;
  END IF;

  -- Verificar valor mínimo
  IF v_coupon.min_order_value > 0 AND p_order_value < v_coupon.min_order_value THEN
    RETURN QUERY SELECT false, 0::NUMERIC, NULL::UUID, 
      format('Valor mínimo do pedido: R$ %s', v_coupon.min_order_value);
    RETURN;
  END IF;

  -- Calcular desconto
  IF v_coupon.discount_type = 'percent' THEN
    v_discount := p_order_value * (v_coupon.discount_value / 100);
  ELSE
    v_discount := v_coupon.discount_value;
  END IF;

  -- Não permitir desconto maior que o valor do pedido
  IF v_discount > p_order_value THEN
    v_discount := p_order_value;
  END IF;

  RETURN QUERY SELECT true, v_discount, v_coupon.id, 'Cupom aplicado com sucesso';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Inserir cupons de exemplo
INSERT INTO public.coupons (code, discount_type, discount_value, min_order_value, expires_at, active) VALUES
  ('BEMVINDO10', 'percent', 10, 0, NOW() + INTERVAL '30 days', true),
  ('PRIMEIRACOMPRA', 'percent', 15, 50, NOW() + INTERVAL '60 days', true),
  ('FRETEGRATIS', 'fixed', 5.99, 30, NOW() + INTERVAL '15 days', true),
  ('DESCULPA5', 'fixed', 5, 0, NOW() + INTERVAL '7 days', true)
ON CONFLICT DO NOTHING;
