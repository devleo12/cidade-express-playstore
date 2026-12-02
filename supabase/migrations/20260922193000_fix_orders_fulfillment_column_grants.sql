-- R9: alinha os grants do Data API com as colunas adicionadas ao fluxo de pedidos.
-- Mantem pickup_code e delivery_code fora dos grants diretos.

GRANT SELECT (
  id, client_id, company_id, courier_id, status, total_price, delivery_fee,
  delivery_address, delivery_city, delivery_state, notes, payment_method,
  payment_status, coupon_id, discount_amount, cancellation_reason, cancelled_by,
  cancelled_at, fulfillment_type, service_completed_at, created_at, updated_at
) ON public.orders TO authenticated;

GRANT INSERT (
  client_id, company_id, status, total_price, delivery_fee, delivery_address,
  delivery_city, delivery_state, notes, payment_method, coupon_id, fulfillment_type
) ON public.orders TO authenticated;

