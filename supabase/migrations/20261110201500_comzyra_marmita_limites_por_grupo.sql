-- Proteção autoritativa: escolha exata das misturas e limites das categorias.
-- A sincronização Comzyra v3 grava addon_ids específicos por grupo em image_meta.groups.
CREATE OR REPLACE FUNCTION public.ce_check_comzyra_meal_order_item()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  meal jsonb;
  required_count integer;
  actual_count integer;
  eligible_count integer;
  group_info jsonb;
  max_group integer;
  min_group integer;
  used_group integer;
  mix_group_id text;
BEGIN
  IF new.product_id IS NULL THEN RETURN new; END IF;
  SELECT image_meta->'meal' INTO meal FROM public.products WHERE id = new.product_id;
  IF meal IS NULL OR NOT COALESCE((meal->>'enabled')::boolean,false) THEN RETURN new; END IF;
  required_count := COALESCE((meal->>'required_mixtures')::integer,0);
  IF required_count NOT IN (1,2) THEN RAISE EXCEPTION 'MARMITA_SEM_REGRA_DE_MISTURAS'; END IF;
  IF COALESCE(jsonb_typeof(new.addons),'null') <> 'array' THEN RAISE EXCEPTION 'MARMITA_MISTURAS_OBRIGATORIAS'; END IF;
  SELECT count(DISTINCT addon->>'id') INTO actual_count
  FROM jsonb_array_elements(new.addons) addon
  WHERE addon->>'id' IN (SELECT jsonb_array_elements_text(COALESCE(meal->'addon_ids','[]'::jsonb)));
  IF actual_count <> required_count THEN
    RAISE EXCEPTION 'MARMITA_MISTURAS_INCORRETAS: escolha % mistura(s)', required_count;
  END IF;
  SELECT count(*) INTO eligible_count FROM public.product_addons a
  WHERE a.product_id=new.product_id AND a.is_available
    AND a.id::text IN (SELECT jsonb_array_elements_text(COALESCE(meal->'addon_ids','[]'::jsonb)))
    AND a.id::text IN (SELECT elem->>'id' FROM jsonb_array_elements(new.addons) elem);
  IF eligible_count<>required_count THEN RAISE EXCEPTION 'MARMITA_MISTURA_INDISPONIVEL'; END IF;
  mix_group_id:=COALESCE(meal->>'mix_group_id','');
  FOR group_info IN SELECT value FROM jsonb_array_elements(COALESCE(
    (SELECT image_meta->'groups' FROM public.products WHERE id=new.product_id),'[]'::jsonb)) LOOP
    IF jsonb_typeof(group_info->'addon_ids')<>'array' THEN CONTINUE; END IF;
    min_group:=GREATEST(0,COALESCE((group_info->>'minimum')::integer,0));
    max_group:=GREATEST(1,COALESCE((group_info->>'maximum')::integer,50));
    IF group_info->>'id'=mix_group_id THEN
      min_group:=required_count;
      max_group:=required_count;
    END IF;
    SELECT count(*) INTO used_group FROM jsonb_array_elements(new.addons) a
      WHERE a->>'id' IN (SELECT jsonb_array_elements_text(group_info->'addon_ids'));
    IF used_group < min_group OR used_group > max_group THEN
      RAISE EXCEPTION 'LIMITE_DE_OPCOES: %, escolha de % ate %',COALESCE(group_info->>'name','grupo'),min_group,max_group;
    END IF;
  END LOOP;
  RETURN new;
END $function$;
