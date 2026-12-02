-- Centralizar conversas CLIENTE <-> LOJA sem expor mensagens do entregador.
-- A migration e idempotente e nao apaga mensagens existentes.
ALTER TABLE public.ce_direct_messages ADD COLUMN IF NOT EXISTS order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL;
ALTER TABLE public.ce_direct_messages ADD COLUMN IF NOT EXISTS source_order_message_id uuid UNIQUE REFERENCES public.order_messages(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ce_direct_messages_source_order_idx ON public.ce_direct_messages(source_order_message_id);
CREATE OR REPLACE FUNCTION public.ce_mirror_order_message_into_direct() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_company uuid; v_client uuid; v_owner uuid; v_thread uuid;
BEGIN
 IF new.sender_role NOT IN ('client','company') OR new.message_type <> 'text' THEN RETURN new; END IF;
 SELECT o.company_id,o.client_id,c.owner_id INTO v_company,v_client,v_owner
 FROM public.orders o JOIN public.companies c ON c.id=o.company_id WHERE o.id=new.order_id;
 IF v_company IS NULL OR v_owner IS NULL OR v_client IS NULL OR new.sender_id NOT IN (v_client,v_owner) THEN RETURN new; END IF;
 INSERT INTO public.ce_direct_threads(company_id,client_id) VALUES(v_company,v_client)
 ON CONFLICT(company_id,client_id) DO UPDATE SET updated_at=now()
 RETURNING id INTO v_thread;
 INSERT INTO public.ce_direct_messages(thread_id,sender_id,body,created_at,order_id,source_order_message_id)
 VALUES(v_thread,new.sender_id,new.message,new.created_at,new.order_id,new.id)
 ON CONFLICT(source_order_message_id) DO NOTHING;
 RETURN new;
END $$;
DROP TRIGGER IF EXISTS ce_order_message_mirror_trg ON public.order_messages;
CREATE TRIGGER ce_order_message_mirror_trg AFTER INSERT ON public.order_messages
 FOR EACH ROW EXECUTE FUNCTION public.ce_mirror_order_message_into_direct();
-- Backfill messages without duplicating historical rows. Does not trigger client pushes for old records.
INSERT INTO public.ce_direct_threads(company_id,client_id)
 SELECT DISTINCT o.company_id,o.client_id FROM public.order_messages m JOIN public.orders o ON o.id=m.order_id
 JOIN public.companies c ON c.id=o.company_id
 WHERE m.sender_role IN ('client','company') AND m.message_type='text' AND c.owner_id IS NOT NULL
 ON CONFLICT(company_id,client_id) DO NOTHING;
-- Backfill: disable only the notification trigger for this statement with a local trigger-bypass GUC.
CREATE OR REPLACE FUNCTION public.ce_direct_message_notify() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE recipient uuid;
BEGIN
 IF current_setting('ce.backfill_messages',true) = 'on' OR new.source_order_message_id IS NOT NULL THEN RETURN new; END IF;
 SELECT CASE WHEN t.client_id=new.sender_id THEN c.owner_id ELSE t.client_id END INTO recipient
 FROM public.ce_direct_threads t JOIN public.companies c ON c.id=t.company_id WHERE t.id=new.thread_id;
 IF recipient IS NOT NULL AND recipient<>new.sender_id THEN
 INSERT INTO public.notifications(user_id,title,message,type,data)
 VALUES(recipient,'Nova mensagem da loja/cliente',left(new.body,160),'chat_message',jsonb_build_object('threadId',new.thread_id,'kind','direct'));
 END IF;
 UPDATE public.ce_direct_threads SET updated_at=now() WHERE id=new.thread_id;
 RETURN new;
END $$;
SELECT set_config('ce.backfill_messages','on',true);
INSERT INTO public.ce_direct_messages(thread_id,sender_id,body,created_at,order_id,source_order_message_id)
 SELECT t.id,m.sender_id,m.message,m.created_at,m.order_id,m.id FROM public.order_messages m
 JOIN public.orders o ON o.id=m.order_id JOIN public.companies c ON c.id=o.company_id
 JOIN public.ce_direct_threads t ON t.company_id=o.company_id AND t.client_id=o.client_id
 WHERE m.sender_role IN ('client','company') AND m.message_type='text' AND m.sender_id IN (o.client_id,c.owner_id)
 ON CONFLICT(source_order_message_id) DO NOTHING;
SELECT set_config('ce.backfill_messages','off',true);
