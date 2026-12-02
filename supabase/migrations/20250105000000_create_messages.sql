-- Criar tabela de mensagens
CREATE TABLE IF NOT EXISTS public.messages (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  read BOOLEAN DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Habilitar RLS
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- Políticas para mensagens
CREATE POLICY "messages_select" ON public.messages
FOR SELECT TO authenticated USING (
  EXISTS (
    SELECT 1 FROM public.orders
    WHERE id = order_id
    AND (client_id = auth.uid() OR courier_id = auth.uid())
  )
);

CREATE POLICY "messages_insert" ON public.messages
FOR INSERT TO authenticated WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.orders
    WHERE id = order_id
    AND (client_id = auth.uid() OR courier_id = auth.uid())
  )
);

-- Habilitar Realtime para a tabela
ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;

-- Criar índice para buscar mensagens por pedido
CREATE INDEX IF NOT EXISTS idx_messages_order_id ON public.messages(order_id, created_at);
