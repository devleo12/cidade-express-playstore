-- Aplicada no Supabase do Cidade Express em migrações menores em 13/11/2026.
-- Esta versão consolidada e idempotente serve como referência do código-fonte.
CREATE TABLE IF NOT EXISTS public.ce_admin_deletion_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  target_user_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 1000),
  outcome text NOT NULL CHECK (outcome IN ('blocked','requested','completed','failed')),
  blockers jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ce_admin_deletion_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ce_admin_deletion_audit FROM PUBLIC,anon,authenticated;
GRANT INSERT,SELECT,UPDATE ON public.ce_admin_deletion_audit TO service_role;

CREATE OR REPLACE FUNCTION public.ce_support_company_profile(p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public' AS $$
DECLARE v_company uuid; v_result jsonb;
BEGIN
 SELECT company_id INTO v_company FROM public.ce_support_sessions
 WHERE id=p_session_id AND admin_user_id=auth.uid() AND status='active' AND expires_at>now()
 AND auth.uid()='dbb81176-8213-4353-a98b-d02689ab54a8'::uuid;
 IF v_company IS NULL THEN RAISE EXCEPTION 'Sessão de suporte inválida' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('name',name,'description',description,'category',category,'phone',phone,
 'logo_url',logo_url,'banner_url',banner_url,'opening_time',to_char(opening_time,'HH24:MI'),
 'closing_time',to_char(closing_time,'HH24:MI'),'days_open',coalesce(to_jsonb(days_open),'[]'::jsonb),
 'accept_orders_outside_hours',accept_orders_outside_hours)
 INTO v_result FROM public.companies WHERE id=v_company;
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION public.ce_support_company_update(p_session_id uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public' AS $$
DECLARE v_company uuid;v_before jsonb;v_after jsonb;v_days integer[];v_logo text;v_banner text;
BEGIN
 SELECT company_id INTO v_company FROM public.ce_support_sessions
 WHERE id=p_session_id AND admin_user_id=auth.uid() AND status='active' AND expires_at>now()
 AND auth.uid()='dbb81176-8213-4353-a98b-d02689ab54a8'::uuid FOR UPDATE;
 IF v_company IS NULL THEN RAISE EXCEPTION 'Sessão inválida ou expirada' USING ERRCODE='42501';END IF;
 IF jsonb_typeof(p_data)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_data) k WHERE k NOT IN
 ('name','description','category','phone','logo_url','banner_url','opening_time','closing_time','days_open','accept_orders_outside_hours'))
 THEN RAISE EXCEPTION 'Campos não autorizados'; END IF;
 IF length(trim(coalesce(p_data->>'name',''))) NOT BETWEEN 2 AND 120 OR
 length(coalesce(p_data->>'description',''))>2000 OR length(trim(coalesce(p_data->>'category',''))) NOT BETWEEN 2 AND 120 OR
 length(coalesce(p_data->>'phone',''))>32 THEN RAISE EXCEPTION 'Dados comerciais inválidos';END IF;
 IF coalesce(p_data->>'opening_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR
 coalesce(p_data->>'closing_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Horário inválido';END IF;
 IF jsonb_typeof(p_data->'days_open')<>'array' OR jsonb_array_length(p_data->'days_open')>7 THEN RAISE EXCEPTION 'Dias inválidos'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_data->'days_open') d WHERE d !~ '^[0-6]$') THEN RAISE EXCEPTION 'Dias inválidos';END IF;
 SELECT coalesce(array_agg(d::integer),'{}'::integer[]) INTO v_days FROM jsonb_array_elements_text(p_data->'days_open') d;
 v_logo:=nullif(trim(coalesce(p_data->>'logo_url','')),'');v_banner:=nullif(trim(coalesce(p_data->>'banner_url','')),'');
 IF (v_logo IS NOT NULL AND (length(v_logo)>1500 OR v_logo !~ '^https://[^[:space:]@]+$')) OR
 (v_banner IS NOT NULL AND (length(v_banner)>1500 OR v_banner !~ '^https://[^[:space:]@]+$')) THEN RAISE EXCEPTION 'URLs HTTPS obrigatórias'; END IF;
 SELECT jsonb_build_object('name',name,'category',category,'phone',phone,'logo_url',logo_url,'banner_url',banner_url,'opening_time',opening_time,'closing_time',closing_time,'days_open',days_open) INTO v_before
 FROM public.companies WHERE id=v_company FOR UPDATE;
 UPDATE public.companies SET name=trim(p_data->>'name'),description=nullif(trim(coalesce(p_data->>'description','')),''),
 category=trim(p_data->>'category'),phone=nullif(trim(coalesce(p_data->>'phone','')),''),
 logo_url=v_logo,banner_url=v_banner,opening_time=(p_data->>'opening_time')::time,
 closing_time=(p_data->>'closing_time')::time,days_open=v_days,
 accept_orders_outside_hours=coalesce((p_data->>'accept_orders_outside_hours')::boolean,false),updated_at=now()
 WHERE id=v_company;
 SELECT jsonb_build_object('name',name,'category',category,'phone',phone,'logo_url',logo_url,'banner_url',banner_url,'opening_time',opening_time,'closing_time',closing_time,'days_open',days_open) INTO v_after
 FROM public.companies WHERE id=v_company;
 INSERT INTO public.ce_support_catalog_audit(session_id,company_id,admin_user_id,action,before_data,after_data)
 VALUES(p_session_id,v_company,auth.uid(),'update',v_before,v_after);
 RETURN jsonb_build_object('success',true,'company_id',v_company);
END $$;
REVOKE ALL ON FUNCTION public.ce_support_company_profile(uuid),public.ce_support_company_update(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_support_company_profile(uuid),public.ce_support_company_update(uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION private.ce_sync_parent_stock_from_variants()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_product uuid:=coalesce(NEW.product_id,OLD.product_id);v_count integer;v_untracked integer;v_total integer;
BEGIN
 SELECT count(*),count(*) FILTER(WHERE stock IS NULL),coalesce(sum(stock),0)::integer INTO v_count,v_untracked,v_total
 FROM public.product_variations WHERE product_id=v_product AND is_available=true;
 IF v_count>0 AND v_untracked=0 THEN
 UPDATE public.products SET stock=v_total,updated_at=now() WHERE id=v_product AND stock IS DISTINCT FROM v_total;
 END IF;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS ce_sync_parent_stock_from_variants ON public.product_variations;
CREATE TRIGGER ce_sync_parent_stock_from_variants AFTER INSERT OR UPDATE OF stock,is_available,product_id OR DELETE
 ON public.product_variations FOR EACH ROW EXECUTE FUNCTION private.ce_sync_parent_stock_from_variants();
REVOKE ALL ON FUNCTION private.ce_sync_parent_stock_from_variants() FROM PUBLIC,anon,authenticated;
