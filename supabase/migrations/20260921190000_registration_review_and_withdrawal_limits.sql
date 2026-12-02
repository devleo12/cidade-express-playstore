-- Cadastro verificado de entregadores/empresas e limites operacionais de saque.

ALTER TABLE public.couriers
  ADD COLUMN IF NOT EXISTS documents_submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ DEFAULT now(),
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS legal_name TEXT,
  ADD COLUMN IF NOT EXISTS cnpj_lookup JSONB;

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS minimum_courier_withdrawal NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (minimum_courier_withdrawal >= 0),
  ADD COLUMN IF NOT EXISTS minimum_company_withdrawal NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (minimum_company_withdrawal >= 0);

CREATE TABLE IF NOT EXISTS public.courier_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  courier_id UUID NOT NULL REFERENCES public.couriers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL CHECK (document_type IN ('cnh','crlv','face')),
  storage_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  UNIQUE (courier_id, document_type, version)
);
CREATE INDEX IF NOT EXISTS idx_courier_documents_review ON public.courier_documents(courier_id, version, document_type);
ALTER TABLE public.courier_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS courier_documents_owner_read ON public.courier_documents;
CREATE POLICY courier_documents_owner_read ON public.courier_documents FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()) OR public.is_admin());
DROP POLICY IF EXISTS courier_documents_owner_insert ON public.courier_documents;
CREATE POLICY courier_documents_owner_insert ON public.courier_documents FOR INSERT TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()) AND EXISTS (
  SELECT 1 FROM public.couriers c WHERE c.id = courier_id AND c.user_id = (SELECT auth.uid())
));
GRANT SELECT, INSERT ON public.courier_documents TO authenticated;
REVOKE ALL ON public.courier_documents FROM anon;

INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
VALUES ('courier-documents','courier-documents',false,10485760,ARRAY['image/jpeg','image/png','image/webp','application/pdf'])
ON CONFLICT (id) DO UPDATE SET public=false, file_size_limit=EXCLUDED.file_size_limit, allowed_mime_types=EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS courier_document_files_read ON storage.objects;
CREATE POLICY courier_document_files_read ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='courier-documents' AND ((storage.foldername(name))[1]=(SELECT auth.uid())::text OR public.is_admin()));
DROP POLICY IF EXISTS courier_document_files_insert ON storage.objects;
CREATE POLICY courier_document_files_insert ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id='courier-documents' AND (storage.foldername(name))[1]=(SELECT auth.uid())::text);
DROP POLICY IF EXISTS courier_document_files_update ON storage.objects;
CREATE POLICY courier_document_files_update ON storage.objects FOR UPDATE TO authenticated
USING (bucket_id='courier-documents' AND (storage.foldername(name))[1]=(SELECT auth.uid())::text)
WITH CHECK (bucket_id='courier-documents' AND (storage.foldername(name))[1]=(SELECT auth.uid())::text);

CREATE UNIQUE INDEX IF NOT EXISTS users_cpf_normalized_unique
ON public.users ((regexp_replace(cpf,'[^0-9]','','g'))) WHERE cpf IS NOT NULL AND length(regexp_replace(cpf,'[^0-9]','','g'))=11;
CREATE UNIQUE INDEX IF NOT EXISTS companies_cnpj_normalized_unique
ON public.companies ((regexp_replace(cnpj,'[^0-9]','','g'))) WHERE cnpj IS NOT NULL AND length(regexp_replace(cnpj,'[^0-9]','','g'))=14;

CREATE OR REPLACE FUNCTION public.sync_registration_identity()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.cpf IS NOT NULL THEN NEW.cpf := regexp_replace(NEW.cpf,'[^0-9]','','g'); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS normalize_user_cpf ON public.users;
CREATE TRIGGER normalize_user_cpf BEFORE INSERT OR UPDATE OF cpf ON public.users FOR EACH ROW EXECUTE FUNCTION public.sync_registration_identity();

CREATE OR REPLACE FUNCTION public.submit_courier_documents(p_documents JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,storage AS $$
DECLARE v_courier public.couriers%ROWTYPE; v_version INTEGER; v_doc JSONB; v_types TEXT[] := '{}';
BEGIN
  SELECT * INTO v_courier FROM public.couriers WHERE user_id=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cadastro de entregador não encontrado'; END IF;
  SELECT COALESCE(max(version),0)+1 INTO v_version FROM public.courier_documents WHERE courier_id=v_courier.id;
  FOR v_doc IN SELECT * FROM jsonb_array_elements(p_documents) LOOP
    IF v_doc->>'document_type' NOT IN ('cnh','crlv','face') THEN RAISE EXCEPTION 'Tipo de documento inválido'; END IF;
    IF v_doc->>'document_type' = ANY(v_types) THEN RAISE EXCEPTION 'Documento duplicado'; END IF;
    v_types := array_append(v_types,v_doc->>'document_type');
    IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='courier-documents' AND name=v_doc->>'storage_path' AND (storage.foldername(name))[1]=auth.uid()::text) THEN
      RAISE EXCEPTION 'Arquivo não localizado no armazenamento privado';
    END IF;
    INSERT INTO public.courier_documents(courier_id,user_id,document_type,storage_path,mime_type,file_name,version)
    VALUES(v_courier.id,auth.uid(),v_doc->>'document_type',v_doc->>'storage_path',v_doc->>'mime_type',v_doc->>'file_name',v_version);
  END LOOP;
  IF NOT (v_types @> ARRAY['cnh','crlv','face']) OR cardinality(v_types)<>3 THEN RAISE EXCEPTION 'Envie CNH, CRLV e foto do rosto'; END IF;
  UPDATE public.couriers SET approval_status='pendente', availability_status='offline', is_online=false,
    documents_submitted_at=now(), review_due_at=now()+interval '5 days', reviewed_at=NULL, reviewed_by=NULL,
    rejection_reason=NULL, blocked_reason=NULL WHERE id=v_courier.id;
  RETURN jsonb_build_object('ok',true,'version',v_version,'review_due_at',now()+interval '5 days');
END $$;
REVOKE ALL ON FUNCTION public.submit_courier_documents(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_courier_documents(JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_courier_registration(p_courier_id UUID,p_decision TEXT,p_reason TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_user UUID; v_version INTEGER;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Acesso restrito'; END IF;
  IF p_decision NOT IN ('approved','rejected') THEN RAISE EXCEPTION 'Decisão inválida'; END IF;
  IF p_decision='rejected' AND nullif(trim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Informe o motivo'; END IF;
  SELECT user_id INTO v_user FROM public.couriers WHERE id=p_courier_id FOR UPDATE;
  SELECT max(version) INTO v_version FROM public.courier_documents WHERE courier_id=p_courier_id;
  IF v_version IS NULL OR (SELECT count(*) FROM public.courier_documents WHERE courier_id=p_courier_id AND version=v_version)<>3 THEN RAISE EXCEPTION 'Documentação incompleta'; END IF;
  UPDATE public.couriers SET approval_status=CASE WHEN p_decision='approved' THEN 'aprovado' ELSE 'bloqueado' END,
    availability_status='offline', is_online=false, approved_at=CASE WHEN p_decision='approved' THEN now() ELSE NULL END,
    approved_by=CASE WHEN p_decision='approved' THEN auth.uid() ELSE NULL END, reviewed_at=now(), reviewed_by=auth.uid(),
    rejection_reason=CASE WHEN p_decision='rejected' THEN trim(p_reason) ELSE NULL END,
    blocked_reason=CASE WHEN p_decision='rejected' THEN trim(p_reason) ELSE NULL END WHERE id=p_courier_id;
  UPDATE public.courier_documents SET status=CASE WHEN p_decision='approved' THEN 'approved' ELSE 'rejected' END,
    rejection_reason=CASE WHEN p_decision='rejected' THEN trim(p_reason) ELSE NULL END,reviewed_at=now(),reviewed_by=auth.uid()
    WHERE courier_id=p_courier_id AND version=v_version;
  INSERT INTO public.notifications(user_id,title,message,type,data) VALUES(v_user,
    CASE WHEN p_decision='approved' THEN 'Cadastro aprovado' ELSE 'Cadastro reprovado' END,
    CASE WHEN p_decision='approved' THEN 'Seu cadastro foi aprovado. Você já pode iniciar as entregas.' ELSE 'Revise os documentos e envie novamente. Motivo: '||trim(p_reason) END,
    CASE WHEN p_decision='approved' THEN 'courier_approved' ELSE 'courier_rejected' END,jsonb_build_object('reason',p_reason));
END $$;
REVOKE ALL ON FUNCTION public.review_courier_registration(UUID,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_courier_registration(UUID,TEXT,TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_withdrawal_minimum()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_min NUMERIC; v_type TEXT;
BEGIN
  SELECT user_type INTO v_type FROM public.users WHERE id=NEW.user_id;
  SELECT CASE WHEN v_type='courier' THEN minimum_courier_withdrawal WHEN v_type='company' THEN minimum_company_withdrawal ELSE 0 END
    INTO v_min FROM public.platform_settings ORDER BY updated_at DESC LIMIT 1;
  IF NEW.amount < COALESCE(v_min,0) THEN RAISE EXCEPTION 'Valor mínimo para saque: R$ %',to_char(v_min,'FM999999990.00'); END IF;
  NEW.user_type := v_type; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS enforce_withdrawal_minimum_trg ON public.withdrawals;
CREATE TRIGGER enforce_withdrawal_minimum_trg BEFORE INSERT ON public.withdrawals FOR EACH ROW EXECUTE FUNCTION public.enforce_withdrawal_minimum();

