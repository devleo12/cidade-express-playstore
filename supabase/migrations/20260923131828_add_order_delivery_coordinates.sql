-- Coordenadas confirmadas pelo cliente para o destino deste pedido.
-- Nunca inferir o destino a partir da posição atual do perfil: o endereço
-- escolhido para uma entrega pode ser diferente da posição do aparelho.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS delivery_latitude numeric,
  ADD COLUMN IF NOT EXISTS delivery_longitude numeric;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_delivery_coordinates_valid
  CHECK (
    (delivery_latitude IS NULL AND delivery_longitude IS NULL)
    OR (delivery_latitude BETWEEN -90 AND 90 AND delivery_longitude BETWEEN -180 AND 180)
  );

GRANT SELECT (delivery_latitude, delivery_longitude),
  INSERT (delivery_latitude, delivery_longitude)
  ON public.orders TO authenticated;

-- O mapa do cliente/loja recebe a posição sem precisar atualizar a página.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'couriers'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.couriers;
  END IF;
END $$;

