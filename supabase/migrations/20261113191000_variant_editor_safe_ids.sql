-- Preserve variant IDs because historical order_items reference them.
CREATE OR REPLACE FUNCTION public.ce_catalog_options_save(
 p_product_id uuid,p_media jsonb,p_variations jsonb DEFAULT NULL,p_session_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public' AS $$
DECLARE v_owner uuid;v_company uuid;v_media jsonb;v_variation jsonb;v_index integer:=0;v_first text;v_images text[]:='{}';v_count integer:=0;v_name text;v_adjust numeric;v_stock integer;v_variant_id uuid;v_seen uuid[]:='{}';
BEGIN
 SELECT c.owner_id,c.id INTO v_owner,v_company FROM public.products p JOIN public.companies c ON c.id=p.company_id WHERE p.id=p_product_id;
 IF v_company IS NULL THEN RAISE EXCEPTION 'Produto não encontrado';END IF;
 IF auth.uid() IS DISTINCT FROM v_owner AND NOT EXISTS(
 SELECT 1 FROM public.ce_support_sessions s WHERE s.id=p_session_id AND s.company_id=v_company AND s.admin_user_id=auth.uid() AND s.status='active' AND s.expires_at>now()
 AND auth.uid()='dbb81176-8213-4353-a98b-d02689ab54a8'::uuid) THEN
 RAISE EXCEPTION 'Sem permissão de catálogo' USING ERRCODE='42501';END IF;
 IF jsonb_typeof(p_media)<>'array' OR jsonb_array_length(p_media)>10 THEN RAISE EXCEPTION 'A galeria permite até 10 mídias';END IF;
 DELETE FROM public.ce_product_media WHERE product_id=p_product_id AND company_id=v_company;
 FOR v_media IN SELECT value FROM jsonb_array_elements(p_media) LOOP
  IF v_media->>'type' NOT IN ('image','video') OR length(v_media->>'url')>1500
   OR coalesce(v_media->>'url','') !~ '^https://[a-zA-Z0-9._/?=%&:~-]+$'
   OR (v_media->>'url') LIKE '%@%' THEN RAISE EXCEPTION 'Mídia inválida: apenas URL HTTPS sem credenciais';END IF;
  IF v_media->>'type'='image' AND v_first IS NULL THEN v_first:=v_media->>'url';END IF;
  IF v_media->>'type'='image' THEN v_images:=array_append(v_images,v_media->>'url');END IF;
  INSERT INTO public.ce_product_media(company_id,product_id,url,media_type,sort_order)
  VALUES(v_company,p_product_id,v_media->>'url',v_media->>'type',v_index);
  v_index:=v_index+1;
 END LOOP;
 UPDATE public.products SET images=v_images,image=v_first,updated_at=now() WHERE id=p_product_id AND company_id=v_company;
 IF p_variations IS NOT NULL THEN
  IF jsonb_typeof(p_variations)<>'array' OR jsonb_array_length(p_variations)>50 THEN RAISE EXCEPTION 'Limite de 50 variações';END IF;
  FOR v_variation IN SELECT value FROM jsonb_array_elements(p_variations) LOOP
   v_name:=left(trim(v_variation->>'name'),80);
   IF length(coalesce(v_name,''))<1 THEN CONTINUE; END IF;
   IF coalesce(v_variation->>'priceAdjustment','0') !~ '^-?[0-9]{1,7}(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'Preço adicional inválido';END IF;
   v_adjust:=(coalesce(v_variation->>'priceAdjustment','0'))::numeric;
   IF v_variation ? 'stock' THEN
    IF (v_variation->>'stock') !~ '^[0-9]{1,7}$' THEN RAISE EXCEPTION 'Estoque inválido da variação %',v_name;END IF;
    v_stock:=(v_variation->>'stock')::integer;
   ELSE v_stock:=NULL;END IF;
   v_variant_id:=NULL;
   IF nullif(v_variation->>'id','') IS NOT NULL THEN
    SELECT id INTO v_variant_id FROM public.product_variations WHERE id=(v_variation->>'id')::uuid AND product_id=p_product_id FOR UPDATE;
    IF v_variant_id IS NULL THEN RAISE EXCEPTION 'A variação não pertence ao produto';END IF;
   ELSE
    SELECT id INTO v_variant_id FROM public.product_variations WHERE product_id=p_product_id AND lower(name)=lower(v_name) ORDER BY position LIMIT 1 FOR UPDATE;
   END IF;
   IF v_variant_id IS NOT NULL THEN
     UPDATE public.product_variations SET name=v_name,price_adjustment=v_adjust,position=v_count,is_available=true,
     stock=CASE WHEN v_variation ? 'stock' THEN v_stock ELSE stock END WHERE id=v_variant_id;
   ELSE
     INSERT INTO public.product_variations(product_id,name,price_adjustment,is_available,position,stock)
     VALUES(p_product_id,v_name,v_adjust,true,v_count,coalesce(v_stock,0)) RETURNING id INTO v_variant_id;
   END IF;
   v_seen:=array_append(v_seen,v_variant_id);v_count:=v_count+1;
  END LOOP;
  UPDATE public.product_variations SET is_available=false WHERE product_id=p_product_id AND NOT(id=ANY(v_seen));
 END IF;
 IF p_session_id IS NOT NULL THEN
  INSERT INTO public.ce_support_catalog_audit(session_id,company_id,admin_user_id,product_id,action,after_data)
  VALUES(p_session_id,v_company,auth.uid(),p_product_id,'update',jsonb_build_object('gallery_count',v_index,'variation_count',v_count));
 END IF;
 RETURN jsonb_build_object('success',true,'gallery_count',v_index,'variation_count',v_count);
END $$;
REVOKE ALL ON FUNCTION public.ce_catalog_options_save(uuid,jsonb,jsonb,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_catalog_options_save(uuid,jsonb,jsonb,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.ce_support_catalog_list(p_session_id uuid,p_limit integer DEFAULT 250)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public' AS $$
DECLARE v_company uuid;v_data jsonb;
BEGIN
 SELECT company_id INTO v_company FROM public.ce_support_sessions
 WHERE id=p_session_id AND admin_user_id=auth.uid() AND status='active' AND expires_at>now()
 AND auth.uid()='dbb81176-8213-4353-a98b-d02689ab54a8'::uuid;
 IF v_company IS NULL THEN RAISE EXCEPTION 'Sessão de suporte inativa ou sem permissão' USING ERRCODE='42501'; END IF;
 IF p_limit<1 OR p_limit>500 THEN RAISE EXCEPTION 'Limite inválido';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object(
 'id',p.id,'name',p.name,'description',p.description,'price',p.price,'stock',p.stock,
 'category',p.category,'image',p.image,
 'gallery',coalesce((SELECT jsonb_agg(jsonb_build_object('url',m.url,'type',m.media_type) ORDER BY m.sort_order) FROM public.ce_product_media m WHERE m.product_id=p.id),'[]'::jsonb),
 'variations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'stock',v.stock,'priceAdjustment',v.price_adjustment,'isAvailable',v.is_available) ORDER BY v.position) FROM public.product_variations v WHERE v.product_id=p.id),'[]'::jsonb)
 ) ORDER BY p.name),'[]'::jsonb) INTO v_data FROM (SELECT * FROM public.products WHERE company_id=v_company ORDER BY name LIMIT p_limit) p;
 RETURN v_data;
END $$;
REVOKE ALL ON FUNCTION public.ce_support_catalog_list(uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_support_catalog_list(uuid,integer) TO authenticated;
