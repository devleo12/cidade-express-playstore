-- Notificações contextuais para cliente, loja e entregador.
-- Sem alterações destrutivas no histórico de avisos.
CREATE OR REPLACE FUNCTION public.ce_enrich_notification_title()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_order uuid;
  v_thread uuid;
  v_company uuid;
  v_company_name text;
  v_client uuid;
  v_owner uuid;
  v_reference text;
  v_event text;
BEGIN
  IF new.type = 'chat_message' THEN
    BEGIN v_thread := nullif(coalesce(new.data->>'threadId',''),'')::uuid; EXCEPTION WHEN invalid_text_representation THEN v_thread := null; END;
    BEGIN v_order := nullif(coalesce(new.data->>'orderId',''),'')::uuid; EXCEPTION WHEN invalid_text_representation THEN v_order := null; END;
    IF v_thread IS NOT NULL THEN
      SELECT t.company_id,t.client_id,c.owner_id,c.name INTO v_company,v_client,v_owner,v_company_name
      FROM public.ce_direct_threads t JOIN public.companies c ON c.id=t.company_id WHERE t.id=v_thread;
      IF v_company IS NOT NULL THEN
        IF new.user_id = v_client THEN
          new.title := 'Nova mensagem da loja ' || left(coalesce(nullif(v_company_name,''),'Cidade Express'),75);
        ELSIF new.user_id = v_owner THEN
          new.title := 'Nova mensagem de cliente • ' || left(coalesce(nullif(v_company_name,''),'Sua loja'),55);
        ELSE
          new.title := 'Nova mensagem da conversa';
        END IF;
        RETURN new;
      END IF;
    END IF;
    IF v_order IS NOT NULL THEN
      SELECT o.company_id,o.client_id,c.owner_id,c.name INTO v_company,v_client,v_owner,v_company_name
      FROM public.orders o JOIN public.companies c ON c.id=o.company_id WHERE o.id=v_order;
      v_reference := upper(left(replace(v_order::text,'-',''),8));
      IF new.user_id = v_client THEN
        new.title := 'Mensagem da loja ' || left(coalesce(v_company_name,'Cidade Express'),65) || ' • pedido #' || v_reference;
      ELSIF new.user_id = v_owner THEN
        new.title := 'Mensagem de cliente • pedido #' || v_reference;
      ELSE
        new.title := 'Mensagem sobre entrega • pedido #' || v_reference;
      END IF;
      RETURN new;
    END IF;
  END IF;
  BEGIN v_order := nullif(coalesce(new.data->>'orderId',new.data->>'order_id',new.data->>'order_id_uuid',''),'')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN v_order := null; END;
  IF v_order IS NOT NULL THEN
    SELECT o.company_id,o.client_id,c.owner_id,c.name INTO v_company,v_client,v_owner,v_company_name
    FROM public.orders o JOIN public.companies c ON c.id=o.company_id WHERE o.id=v_order;
    IF v_company IS NOT NULL THEN
      v_reference := upper(left(replace(v_order::text,'-',''),8));
      IF new.type IN ('order_received','new_order') THEN
        new.title := 'Novo pedido #'||v_reference||' • '||left(coalesce(v_company_name,'Loja'),50);
      ELSIF new.type IN ('order_update','order_status','order_accepted','order_ready','order_delivered','order_cancelled') THEN
        v_event := CASE new.type WHEN 'order_cancelled' THEN 'Pedido cancelado' WHEN 'order_delivered' THEN 'Pedido entregue' WHEN 'order_ready' THEN 'Pedido pronto' WHEN 'order_accepted' THEN 'Pedido aceito' ELSE 'Atualização do pedido' END;
        new.title := v_event || ' #' || v_reference || ' • ' || left(coalesce(v_company_name,'Loja'),50);
      ELSIF new.type IN ('delivery_assigned','delivery_update','delivery_request','courier_assigned') THEN
        new.title := 'Atualização da entrega #' || v_reference || ' • ' || left(coalesce(v_company_name,'Loja'),50);
      ELSIF new.type IN ('payment_received','payment_confirmed','payment_pending') THEN
        new.title := 'Pagamento do pedido #' || v_reference || ' • ' || left(coalesce(v_company_name,'Loja'),50);
      END IF;
    END IF;
  END IF;
  RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.ce_enrich_notification_title() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ce_enrich_notification_title_trg ON public.notifications;
CREATE TRIGGER ce_enrich_notification_title_trg BEFORE INSERT ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.ce_enrich_notification_title();
