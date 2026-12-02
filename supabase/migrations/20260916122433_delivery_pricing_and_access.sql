-- O Data API exige GRANT alem das politicas RLS existentes.
-- Acesso aos pedidos apenas nas colunas sem codigos antifraude.
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.couriers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

GRANT SELECT (id, client_id, company_id, courier_id, status, total_price,
  delivery_fee, delivery_address, delivery_city, delivery_state, notes,
  payment_method, payment_status, coupon_id, discount_amount,
  cancellation_reason, cancelled_by, cancelled_at, created_at, updated_at)
  ON public.orders TO authenticated;
GRANT INSERT (client_id, company_id, status, total_price, delivery_fee,
  delivery_address, delivery_city, delivery_state, notes, payment_method,
  coupon_id) ON public.orders TO authenticated;
GRANT SELECT, INSERT ON public.order_items TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO authenticated;
GRANT DELETE ON public.companies TO authenticated;
GRANT DELETE ON public.couriers TO authenticated;
GRANT SELECT ON public.payments TO authenticated;

-- Precificacao global. Zero preserva a regra atual ate o administrador ativar
-- explicitamente a parcela por distancia.
ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS extra_km_fee NUMERIC(10,2) NOT NULL DEFAULT 0
    CHECK (extra_km_fee >= 0),
  ADD COLUMN IF NOT EXISTS included_delivery_km NUMERIC(10,2) NOT NULL DEFAULT 2
    CHECK (included_delivery_km >= 0);

-- As politicas RLS de 20250122000000 restringem cada operacao ao dono,
-- participante do pedido ou administrador. Nunca conceder UPDATE de
-- payments ao cliente: somente as Edge Functions fazem a conciliacao.

