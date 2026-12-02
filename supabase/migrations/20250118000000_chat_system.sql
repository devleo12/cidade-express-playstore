-- Tabela de chat por pedido (cliente <-> loja <-> entregador)
CREATE TABLE IF NOT EXISTS public.order_messages (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  order_id     UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  sender_id    UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sender_role  TEXT CHECK (sender_role IN ('client','company','courier','admin','system')),
  message      TEXT NOT NULL,
  message_type TEXT DEFAULT 'text' CHECK (message_type IN ('text','system')),
  read_by      UUID[] DEFAULT '{}',
  created_at   TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.order_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "order_messages_select" ON public.order_messages;
CREATE POLICY "order_messages_select" ON public.order_messages
FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.orders o WHERE o.id=order_id AND (
    o.client_id=auth.uid()
    OR o.courier_id IN (SELECT id FROM public.couriers WHERE user_id=auth.uid())
    OR o.company_id IN (SELECT id FROM public.companies WHERE owner_id=auth.uid())
    OR EXISTS (SELECT 1 FROM public.users WHERE id=auth.uid() AND user_type='admin')
  ))
);

DROP POLICY IF EXISTS "order_messages_insert" ON public.order_messages;
CREATE POLICY "order_messages_insert" ON public.order_messages
FOR INSERT TO authenticated WITH CHECK (
  sender_id=auth.uid()
  AND EXISTS (SELECT 1 FROM public.orders o WHERE o.id=order_id AND (
    o.client_id=auth.uid()
    OR o.courier_id IN (SELECT id FROM public.couriers WHERE user_id=auth.uid())
    OR o.company_id IN (SELECT id FROM public.companies WHERE owner_id=auth.uid())
    OR EXISTS (SELECT 1 FROM public.users WHERE id=auth.uid() AND user_type='admin')
  ))
);

DROP POLICY IF EXISTS "order_messages_update" ON public.order_messages;
CREATE POLICY "order_messages_update" ON public.order_messages
FOR UPDATE TO authenticated USING (
  EXISTS (SELECT 1 FROM public.orders o WHERE o.id=order_id AND (
    o.client_id=auth.uid()
    OR o.courier_id IN (SELECT id FROM public.couriers WHERE user_id=auth.uid())
    OR o.company_id IN (SELECT id FROM public.companies WHERE owner_id=auth.uid())
  ))
);

DROP POLICY IF EXISTS "order_messages_service_role" ON public.order_messages;
CREATE POLICY "order_messages_service_role" ON public.order_messages
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE INDEX IF NOT EXISTS idx_order_messages_order
  ON public.order_messages (order_id, created_at ASC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename='order_messages') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.order_messages;
  END IF;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'Realtime: %', SQLERRM;
END $$;

