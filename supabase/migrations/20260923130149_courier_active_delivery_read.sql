-- O prazo e uma informacao operacional do pedido, protegida pela RLS de orders.
-- Nao conceder SELECT amplo: pickup_code e delivery_code permanecem secretos.
GRANT SELECT (delivery_due_at) ON public.orders TO authenticated;

