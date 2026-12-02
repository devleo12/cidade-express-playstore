-- Já aplicado em produção em 10/11/2026 (referência para novos ambientes).
CREATE TABLE IF NOT EXISTS public.comzyra_addon_links(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
 external_addon_id uuid NOT NULL,
 city_addon_id uuid NOT NULL REFERENCES public.product_addons(id) ON DELETE CASCADE,
 last_synced_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(company_id,product_id,external_addon_id),UNIQUE(city_addon_id)
);
CREATE INDEX IF NOT EXISTS comzyra_addon_links_product_idx ON public.comzyra_addon_links(company_id,product_id);
ALTER TABLE public.comzyra_addon_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.comzyra_addon_links FROM public,anon,authenticated;
GRANT ALL ON public.comzyra_addon_links TO service_role;
CREATE OR REPLACE FUNCTION public.ce_check_comzyra_meal_order_item()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE meal jsonb; required_count integer; actual_count integer; eligible_count integer;
BEGIN
 IF new.product_id IS NULL THEN RETURN new; END IF;
 SELECT image_meta->'meal' INTO meal FROM public.products WHERE id=new.product_id;
 IF meal IS NULL OR coalesce((meal->>'enabled')::boolean,false)=false THEN RETURN new; END IF;
 required_count:=coalesce((meal->>'required_mixtures')::integer,0);
 IF required_count NOT IN (1,2) THEN RAISE EXCEPTION 'MARMITA_SEM_REGRA_DE_MISTURAS'; END IF;
 IF coalesce(jsonb_typeof(new.addons),'null')<>'array' THEN RAISE EXCEPTION 'MARMITA_MISTURAS_OBRIGATORIAS'; END IF;
 SELECT count(distinct addon->>'id') INTO actual_count FROM jsonb_array_elements(new.addons) addon WHERE addon->>'id' IN (SELECT jsonb_array_elements_text(coalesce(meal->'addon_ids','[]'::jsonb)));
 IF actual_count<>required_count THEN RAISE EXCEPTION 'MARMITA_MISTURAS_INCORRETAS: escolha % mistura(s)',required_count; END IF;
 SELECT count(*) INTO eligible_count FROM public.product_addons a WHERE a.product_id=new.product_id AND a.is_available AND a.id::text IN (SELECT jsonb_array_elements_text(coalesce(meal->'addon_ids','[]'::jsonb))) AND a.id::text IN (SELECT elem->>'id' FROM jsonb_array_elements(new.addons) elem);
 IF eligible_count<>required_count THEN RAISE EXCEPTION 'MARMITA_MISTURA_INDISPONIVEL'; END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.ce_check_comzyra_meal_order_item() FROM public,anon,authenticated;
DROP TRIGGER IF EXISTS ce_order_item_meal_choices ON public.order_items;
CREATE TRIGGER ce_order_item_meal_choices BEFORE INSERT OR UPDATE OF product_id,addons ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.ce_check_comzyra_meal_order_item();
