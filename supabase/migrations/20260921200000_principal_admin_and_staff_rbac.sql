-- Separa o administrador principal dos colaboradores operacionais.
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_user_type_check;
ALTER TABLE public.users ADD CONSTRAINT users_user_type_check
  CHECK (user_type IN ('client','company','courier','admin','staff'));

CREATE TABLE IF NOT EXISTS public.staff_members (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  operational_role TEXT NOT NULL CHECK (operational_role IN (
    'registration_analyst','support_agent','operations_agent','operations_supervisor'
  )),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_members FROM anon;
GRANT SELECT ON public.staff_members TO authenticated;

CREATE OR REPLACE FUNCTION public.is_principal_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT EXISTS (SELECT 1 FROM public.users WHERE id=auth.uid() AND user_type='admin' AND lower(email)='contato@idenweb.com.br')
$$;
REVOKE ALL ON FUNCTION public.is_principal_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_principal_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.staff_has_permission(p_permission TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT public.is_principal_admin() OR EXISTS (
    SELECT 1 FROM public.staff_members s WHERE s.user_id=auth.uid() AND s.is_active AND (
      (p_permission='registrations.review' AND s.operational_role IN ('registration_analyst','operations_supervisor')) OR
      (p_permission='support.manage' AND s.operational_role IN ('support_agent','operations_supervisor')) OR
      (p_permission='operations.view' AND s.operational_role IN ('operations_agent','operations_supervisor'))
    )
  )
$$;
REVOKE ALL ON FUNCTION public.staff_has_permission(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.staff_has_permission(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.protect_courier_approval()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() OR public.staff_has_permission('registrations.review') THEN RETURN NEW; END IF;
  NEW.approval_status:=OLD.approval_status; NEW.approved_at:=OLD.approved_at; NEW.approved_by:=OLD.approved_by;
  NEW.blocked_reason:=OLD.blocked_reason; NEW.rejection_reason:=OLD.rejection_reason;
  NEW.total_deliveries:=OLD.total_deliveries; NEW.rating:=OLD.rating;
  IF OLD.approval_status<>'aprovado' THEN NEW.availability_status:='offline'; NEW.is_online:=false; END IF;
  RETURN NEW;
END $$;

DROP POLICY IF EXISTS staff_members_self_or_principal ON public.staff_members;
CREATE POLICY staff_members_self_or_principal ON public.staff_members FOR SELECT TO authenticated
USING (user_id=(SELECT auth.uid()) OR public.is_principal_admin());

-- Documentos: somente dono, analistas autorizados e administrador principal.
DROP POLICY IF EXISTS courier_documents_owner_read ON public.courier_documents;
CREATE POLICY courier_documents_owner_read ON public.courier_documents FOR SELECT TO authenticated
USING (user_id=(SELECT auth.uid()) OR public.staff_has_permission('registrations.review'));
DROP POLICY IF EXISTS courier_document_files_read ON storage.objects;
CREATE POLICY courier_document_files_read ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='courier-documents' AND ((storage.foldername(name))[1]=(SELECT auth.uid())::text OR public.staff_has_permission('registrations.review')));

-- Analistas só enxergam os cadastros necessários para a análise.
DROP POLICY IF EXISTS staff_review_companies ON public.companies;
CREATE POLICY staff_review_companies ON public.companies FOR SELECT TO authenticated
USING (public.staff_has_permission('registrations.review'));
DROP POLICY IF EXISTS staff_review_couriers ON public.couriers;
CREATE POLICY staff_review_couriers ON public.couriers FOR SELECT TO authenticated
USING (public.staff_has_permission('registrations.review'));

-- Suporte só acessa tickets e mensagens; dados financeiros permanecem fora.
DROP POLICY IF EXISTS staff_support_tickets_select ON public.support_tickets;
CREATE POLICY staff_support_tickets_select ON public.support_tickets FOR SELECT TO authenticated
USING (public.staff_has_permission('support.manage'));
DROP POLICY IF EXISTS staff_support_tickets_update ON public.support_tickets;
CREATE POLICY staff_support_tickets_update ON public.support_tickets FOR UPDATE TO authenticated
USING (public.staff_has_permission('support.manage')) WITH CHECK (public.staff_has_permission('support.manage'));
DROP POLICY IF EXISTS staff_support_messages_select ON public.support_ticket_messages;
CREATE POLICY staff_support_messages_select ON public.support_ticket_messages FOR SELECT TO authenticated
USING (public.staff_has_permission('support.manage'));
DROP POLICY IF EXISTS staff_support_messages_insert ON public.support_ticket_messages;
CREATE POLICY staff_support_messages_insert ON public.support_ticket_messages FOR INSERT TO authenticated
WITH CHECK (public.staff_has_permission('support.manage') AND sender_id=(SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.review_courier_registration(p_courier_id UUID,p_decision TEXT,p_reason TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_user UUID; v_version INTEGER;
BEGIN
  IF NOT public.staff_has_permission('registrations.review') THEN RAISE EXCEPTION 'Acesso restrito'; END IF;
  IF p_decision NOT IN ('approved','rejected') THEN RAISE EXCEPTION 'Decisão inválida'; END IF;
  IF p_decision='rejected' AND nullif(trim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Informe o motivo'; END IF;
  SELECT user_id INTO v_user FROM public.couriers WHERE id=p_courier_id FOR UPDATE;
  SELECT max(version) INTO v_version FROM public.courier_documents WHERE courier_id=p_courier_id;
  IF v_version IS NULL OR (SELECT count(*) FROM public.courier_documents WHERE courier_id=p_courier_id AND version=v_version)<>3 THEN RAISE EXCEPTION 'Documentação incompleta'; END IF;
  UPDATE public.couriers SET approval_status=CASE WHEN p_decision='approved' THEN 'aprovado' ELSE 'bloqueado' END,
    availability_status='offline',is_online=false,approved_at=CASE WHEN p_decision='approved' THEN now() ELSE NULL END,
    approved_by=CASE WHEN p_decision='approved' THEN auth.uid() ELSE NULL END,reviewed_at=now(),reviewed_by=auth.uid(),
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

CREATE OR REPLACE FUNCTION public.review_company_registration(p_company_id UUID,p_decision TEXT,p_reason TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_owner UUID; v_name TEXT;
BEGIN
  IF NOT public.staff_has_permission('registrations.review') THEN RAISE EXCEPTION 'Acesso restrito'; END IF;
  IF p_decision NOT IN ('approved','rejected') THEN RAISE EXCEPTION 'Decisão inválida'; END IF;
  IF p_decision='rejected' AND nullif(trim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Informe o motivo'; END IF;
  UPDATE public.companies SET status=CASE WHEN p_decision='approved' THEN 'aprovado' ELSE 'bloqueado' END,
    is_open=CASE WHEN p_decision='approved' THEN is_open ELSE false END,reviewed_at=now(),reviewed_by=auth.uid(),
    rejection_reason=CASE WHEN p_decision='rejected' THEN trim(p_reason) ELSE NULL END
    WHERE id=p_company_id RETURNING owner_id,name INTO v_owner,v_name;
  INSERT INTO public.notifications(user_id,title,message,type,data) VALUES(v_owner,
    CASE WHEN p_decision='approved' THEN 'Empresa aprovada' ELSE 'Cadastro reprovado' END,
    CASE WHEN p_decision='approved' THEN 'Sua empresa "'||v_name||'" foi aprovada.' ELSE 'Motivo: '||trim(p_reason) END,
    CASE WHEN p_decision='approved' THEN 'company_approved' ELSE 'company_rejected' END,jsonb_build_object('reason',p_reason));
END $$;
REVOKE ALL ON FUNCTION public.review_company_registration(UUID,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_company_registration(UUID,TEXT,TEXT) TO authenticated;

-- A listagem administrativa não pode expor dados a funcionários sem o cargo correto.
CREATE OR REPLACE FUNCTION public.admin_list_couriers()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v_result JSONB;
BEGIN
  IF NOT public.staff_has_permission('registrations.review') THEN RAISE EXCEPTION 'Acesso restrito' USING ERRCODE='42501'; END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(c) || jsonb_build_object('user',jsonb_build_object('name',u.name,'email',u.email,'phone',u.phone)) ORDER BY c.created_at DESC),'[]'::jsonb)
  INTO v_result FROM public.couriers c JOIN public.users u ON u.id=c.user_id;
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.admin_list_couriers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_couriers() TO authenticated;

