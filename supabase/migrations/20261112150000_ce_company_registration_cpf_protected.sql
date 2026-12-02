-- Cidade Express: lojas cadastradas com CPF ou CNPJ. CPF mantido somente no cadastro protegido do titular.
-- Esta migration consolida as mudanças publicadas em produção em 2026-11-12.
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS registration_document_type text NOT NULL DEFAULT 'cnpj';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ce_companies_registration_document_type_check') THEN
    ALTER TABLE public.companies ADD CONSTRAINT ce_companies_registration_document_type_check
      CHECK(registration_document_type IN ('cpf','cnpj'));
  END IF;
END $$;
CREATE OR REPLACE FUNCTION private.ce_is_valid_cpf(p_cpf text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='pg_catalog' AS $$
DECLARE s text:=regexp_replace(coalesce(p_cpf,''),'[^0-9]','','g'); i int; sum_a int; check_a int;
BEGIN
  IF length(s)<>11 OR s ~ '^([0-9])\1{10}$' THEN RETURN false; END IF;
  FOR i IN 9..10 LOOP
    sum_a:=0;
    FOR j IN 1..i LOOP sum_a:=sum_a+(substr(s,j,1)::int)*(i+2-j); END LOOP;
    check_a:=(sum_a*10)%11;
    IF check_a=10 THEN check_a:=0; END IF;
    IF check_a<>substr(s,i+1,1)::int THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END; $$;
CREATE OR REPLACE FUNCTION private.ce_company_document_integrity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_owner_cpf text; v_requested text;
BEGIN
  IF NEW.owner_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN
    SELECT lower(nullif(raw_user_meta_data->>'company_document_type','')) INTO v_requested
    FROM auth.users WHERE id=NEW.owner_id;
    IF v_requested='cpf' THEN NEW.registration_document_type:='cpf'; END IF;
  END IF;
  IF NEW.registration_document_type='cpf' THEN
    SELECT regexp_replace(coalesce(u.cpf,''),'[^0-9]','','g') INTO v_owner_cpf
    FROM public.users u WHERE u.id=NEW.owner_id;
    IF NOT private.ce_is_valid_cpf(v_owner_cpf) THEN
      RAISE EXCEPTION 'CPF válido do titular é obrigatório para loja de pessoa física' USING ERRCODE='23514';
    END IF;
    NEW.cnpj:=NULL;
  END IF;
  IF TG_OP='UPDATE' AND NEW.registration_document_type IS DISTINCT FROM OLD.registration_document_type THEN
    NEW.status:='pendente';
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS ce_company_document_integrity_trg ON public.companies;
CREATE TRIGGER ce_company_document_integrity_trg BEFORE INSERT OR UPDATE OF cnpj,owner_id,registration_document_type
  ON public.companies FOR EACH ROW EXECUTE FUNCTION private.ce_company_document_integrity();
REVOKE ALL ON FUNCTION private.ce_company_document_integrity() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.ce_is_valid_cpf(text) FROM PUBLIC,anon,authenticated;
-- Segurança: nenhum CPF pessoal em coluna publicamente legível de companies.
ALTER TABLE public.companies DROP COLUMN IF EXISTS cpf;

CREATE OR REPLACE FUNCTION private.ce_withdrawal_document_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_type text;v_doc text;v_key text;v_required_type text;
BEGIN
  IF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status='processing' THEN
    RAISE EXCEPTION 'Saque precisa de aprovação administrativa prévia' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND
    (NEW.status IS DISTINCT FROM OLD.status OR NEW.pix_key IS DISTINCT FROM OLD.pix_key OR
     NEW.pix_key_type IS DISTINCT FROM OLD.pix_key_type OR NEW.amount IS DISTINCT FROM OLD.amount OR
     NEW.user_id IS DISTINCT FROM OLD.user_id) AND NEW.status IN ('pending','approved','processing')) THEN
    SELECT user_type INTO v_type FROM public.users WHERE id=NEW.user_id;
    v_key:=regexp_replace(coalesce(NEW.pix_key,''),'[^0-9]','','g');
    IF v_type='courier' THEN
      SELECT regexp_replace(coalesce(c.cpf,u.cpf,''),'[^0-9]','','g') INTO v_doc
      FROM public.couriers c JOIN public.users u ON u.id=c.user_id WHERE c.user_id=NEW.user_id;
      v_required_type:='cpf';
      IF NEW.amount<50 THEN RAISE EXCEPTION 'Saque mínimo do entregador: R$ 50,00'; END IF;
    ELSIF v_type='company' THEN
      SELECT CASE WHEN c.registration_document_type='cpf' THEN 'cpf' ELSE 'cnpj' END,
        regexp_replace(coalesce(CASE WHEN c.registration_document_type='cpf' THEN u.cpf ELSE c.cnpj END,''),'[^0-9]','','g')
      INTO v_required_type,v_doc FROM public.companies c JOIN public.users u ON u.id=c.owner_id
      WHERE c.owner_id=NEW.user_id LIMIT 1;
      IF NEW.amount<100 THEN RAISE EXCEPTION 'Saque mínimo da loja: R$ 100,00'; END IF;
    ELSE
      RAISE EXCEPTION 'Perfil sem permissão de saque' USING ERRCODE='42501';
    END IF;
    IF v_required_type IS NULL OR NEW.pix_key_type IS DISTINCT FROM v_required_type
       OR length(v_key)<>(CASE WHEN v_required_type='cpf' THEN 11 ELSE 14 END)
       OR v_key IS DISTINCT FROM v_doc THEN
      RAISE EXCEPTION 'A chave Pix deve ser CPF ou CNPJ do titular cadastrado' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.ce_withdrawal_document_guard() FROM PUBLIC,anon,authenticated;
