-- City Express: inventory of each selected variation, atomic reservation and cancellation.
-- Existing variations keep stock NULL (legacy product-level inventory) until merchant sets quantities.
ALTER TABLE public.product_variations ADD COLUMN IF NOT EXISTS stock integer;
ALTER TABLE public.product_variations ALTER COLUMN stock SET DEFAULT 0;
ALTER TABLE public.product_variations ADD COLUMN IF NOT EXISTS sku text;
ALTER TABLE public.product_variations ADD CONSTRAINT ce_variant_stock_nonnegative CHECK(stock IS NULL OR stock >= 0);
CREATE INDEX IF NOT EXISTS ce_variant_stock_lookup ON public.product_variations(product_id,is_available,stock);
CREATE TABLE IF NOT EXISTS private.ce_variation_inventory_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 order_item_id uuid NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
 order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
 variation_id uuid NOT NULL REFERENCES public.product_variations(id),
 action text NOT NULL CHECK(action IN ('reserved','released')),
 quantity integer NOT NULL CHECK(quantity>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(order_item_id,action)
);
REVOKE ALL ON private.ce_variation_inventory_events FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.decrement_product_stock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_product public.products%rowtype;v_variation public.product_variations%rowtype;v_before integer;v_after integer;
BEGIN
 SELECT * INTO v_product FROM public.products WHERE id=NEW.product_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Produto não encontrado';END IF;
 IF v_product.item_type='service' OR public.ce_food_service_uses_availability(v_product.company_id) THEN RETURN NEW;END IF;
 IF NEW.variation_id IS NULL AND EXISTS(SELECT 1 FROM public.product_variations WHERE product_id=NEW.product_id AND stock IS NOT NULL AND is_available) THEN
  RAISE EXCEPTION 'Escolha o tamanho ou a opção disponível antes de finalizar o pedido' USING ERRCODE='23514';
 END IF;
 IF NEW.variation_id IS NOT NULL THEN
  SELECT * INTO v_variation FROM public.product_variations WHERE id=NEW.variation_id AND product_id=NEW.product_id AND is_available FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Variação inválida ou indisponível' USING ERRCODE='23514';END IF;
  IF v_variation.stock IS NOT NULL THEN
    v_before:=v_variation.stock;
    IF v_before<NEW.quantity THEN RAISE EXCEPTION 'Estoque insuficiente no tamanho/opção %: disponível %',v_variation.name,v_before USING ERRCODE='23514';END IF;
    v_after:=v_before-NEW.quantity;
    UPDATE public.product_variations SET stock=v_after WHERE id=v_variation.id AND stock=v_before;
    IF NOT FOUND THEN RAISE EXCEPTION 'Estoque alterado simultaneamente; tente novamente' USING ERRCODE='40001';END IF;
    INSERT INTO private.ce_variation_inventory_events(order_item_id,order_id,variation_id,action,quantity)
    VALUES(NEW.id,NEW.order_id,v_variation.id,'reserved',NEW.quantity);
    INSERT INTO public.inventory_movements(company_id,product_id,order_id,movement_type,quantity_delta,stock_before,stock_after,reason,created_by)
    VALUES(v_product.company_id,v_product.id,NEW.order_id,'sale',-NEW.quantity,v_before,v_after,'Reserva da variação '||v_variation.name,auth.uid());
    RETURN NEW;
  END IF;
 END IF;
 v_before:=coalesce(v_product.stock,0);
 IF v_before<NEW.quantity THEN RAISE EXCEPTION 'Estoque insuficiente para %: disponível %',v_product.name,v_before USING ERRCODE='23514';END IF;
 v_after:=v_before-NEW.quantity;
 UPDATE public.products SET stock=v_after,is_available=CASE WHEN v_after=0 THEN false ELSE is_available END WHERE id=NEW.product_id;
 INSERT INTO public.inventory_movements(company_id,product_id,order_id,movement_type,quantity_delta,stock_before,stock_after,reason,created_by)
 VALUES(v_product.company_id,v_product.id,NEW.order_id,'sale',-NEW.quantity,v_before,v_after,'Reserva automática do pedido',auth.uid());
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.decrement_product_stock() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.restore_stock_on_cancel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_item record;v_stock integer;v_after integer;v_variant uuid;
BEGIN
 IF NEW.status IS DISTINCT FROM 'cancelled' OR OLD.status IS NOT DISTINCT FROM 'cancelled' THEN RETURN NEW;END IF;
 FOR v_item IN
  SELECT oi.id item_id,oi.product_id,oi.variation_id,oi.quantity,p.company_id,p.item_type
  FROM public.order_items oi JOIN public.products p ON p.id=oi.product_id
  WHERE oi.order_id=NEW.id AND p.item_type<>'service' AND NOT public.ce_food_service_uses_availability(p.company_id)
  ORDER BY oi.product_id,oi.variation_id NULLS FIRST,oi.id
 LOOP
  SELECT e.variation_id INTO v_variant FROM private.ce_variation_inventory_events e
   WHERE e.order_item_id=v_item.item_id AND e.action='reserved';
  IF v_variant IS NOT NULL THEN
   -- One restore per reserved item. The unique key makes repeated callbacks harmless.
   INSERT INTO private.ce_variation_inventory_events(order_item_id,order_id,variation_id,action,quantity)
   VALUES(v_item.item_id,NEW.id,v_variant,'released',v_item.quantity) ON CONFLICT(order_item_id,action) DO NOTHING;
   IF FOUND THEN
    SELECT stock INTO v_stock FROM public.product_variations WHERE id=v_variant FOR UPDATE;
    IF v_stock IS NULL THEN RAISE EXCEPTION 'Variação rastreada sem saldo para reposição' USING ERRCODE='23514'; END IF;
    v_after:=v_stock+v_item.quantity;
    UPDATE public.product_variations SET stock=v_after WHERE id=v_variant;
    INSERT INTO public.inventory_movements(company_id,product_id,order_id,movement_type,quantity_delta,stock_before,stock_after,reason,created_by)
    VALUES(v_item.company_id,v_item.product_id,NEW.id,'cancellation',v_item.quantity,v_stock,v_after,'Reposição de estoque da variação '||v_variant,auth.uid());
   END IF;
  ELSE
   SELECT stock INTO v_stock FROM public.products WHERE id=v_item.product_id FOR UPDATE;
   v_after:=coalesce(v_stock,0)+v_item.quantity;
   UPDATE public.products SET stock=v_after,is_available=true WHERE id=v_item.product_id;
   INSERT INTO public.inventory_movements(company_id,product_id,order_id,movement_type,quantity_delta,stock_before,stock_after,reason,created_by)
   VALUES(v_item.company_id,v_item.product_id,NEW.id,'cancellation',v_item.quantity,coalesce(v_stock,0),v_after,'Reposição por cancelamento',auth.uid());
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.restore_stock_on_cancel() FROM PUBLIC,anon,authenticated;
