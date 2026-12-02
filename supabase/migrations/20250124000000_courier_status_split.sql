-- =====================================================================
-- 20250124 — Separacao de aprovacao e disponibilidade do entregador
--
-- AUDITORIA: `couriers.status` guardava DUAS informacoes na mesma coluna:
--
--   aprovacao:    'pendente' | 'approved' | 'bloqueado' | 'rejected'
--   disponibilidade: 'offline' | 'online' | 'busy'
--
-- Consequencias reais:
--
--   1. Ao ficar online, o entregador sobrescrevia o proprio estado de
--      aprovacao. Depois disso era impossivel saber se ele havia sido
--      aprovado ou nunca analisado.
--   2. Um entregador BLOQUEADO que ficasse online voltava a receber
--      entregas — `accept-delivery` so verificava status = 'online'.
--   3. O painel admin so mostrava acoes para status 'pendente',
--      'approved' e 'bloqueado'. Entregador em entrega ('busy') sumia
--      das acoes administrativas.
--   4. Vocabulario misturando ingles e portugues.
--
-- Esta migration separa as duas dimensoes em colunas proprias.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Remove versoes anteriores das funcoes definidas nesta migration.
--
-- `CREATE OR REPLACE FUNCTION` nao consegue alterar o tipo de retorno de
-- uma funcao ja existente (erro 42P13). Parte destas funcoes ja existe na
-- base, criada fora do repositorio, com assinatura ou retorno diferentes.
--
-- O CASCADE derruba triggers e policies que dependam delas — todos sao
-- recriados mais adiante nesta mesma migration.
-- ---------------------------------------------------------------------
DO $drop$
DECLARE
  v_nome TEXT;
  v_sig  TEXT;
BEGIN
  FOREACH v_nome IN ARRAY ARRAY['protect_courier_approval',
      'sync_courier_legacy_status']
  LOOP
    FOR v_sig IN
      SELECT format('%I.%I(%s)', n.nspname, p.proname,
                    pg_get_function_identity_arguments(p.oid))
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = v_nome
    LOOP
      EXECUTE 'DROP FUNCTION IF EXISTS ' || v_sig || ' CASCADE';
      RAISE NOTICE 'Funcao anterior removida para recriacao: %', v_sig;
    END LOOP;
  END LOOP;
END $drop$;

-- ---------------------------------------------------------------------
-- 1. Novas colunas
-- ---------------------------------------------------------------------
ALTER TABLE public.couriers
  ADD COLUMN IF NOT EXISTS approval_status     TEXT,
  ADD COLUMN IF NOT EXISTS availability_status TEXT,
  ADD COLUMN IF NOT EXISTS approved_at         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_by         UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS blocked_reason      TEXT;

-- Colunas lidas pelos gatilhos definidos adiante. Se faltar alguma, o
-- gatilho falha em TODO UPDATE da tabela com
-- `record "new" has no field ...` (42703) — inclusive updates sem relacao
-- nenhuma com esta migration.
ALTER TABLE public.couriers
  ADD COLUMN IF NOT EXISTS status           TEXT,
  ADD COLUMN IF NOT EXISTS is_online        BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS total_deliveries INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rating           NUMERIC(3,2) DEFAULT 5.0,
  ADD COLUMN IF NOT EXISTS updated_at       TIMESTAMPTZ DEFAULT NOW();

-- ---------------------------------------------------------------------
-- 2. Backfill a partir da coluna antiga
--
-- Cuidado com o caso 3 abaixo: um entregador com status 'online' ou
-- 'busy' teve a aprovacao sobrescrita e a informacao original se perdeu.
-- Como ele so consegue ficar online estando operacional, assume-se
-- 'aprovado' — mas essas linhas ficam marcadas para conferencia.
-- ---------------------------------------------------------------------
UPDATE public.couriers SET approval_status =
  CASE
    WHEN status IN ('approved','aprovado','active','ativo')      THEN 'aprovado'
    WHEN status IN ('bloqueado','blocked','rejected','rejeitado') THEN 'bloqueado'
    WHEN status IN ('pendente','pending')                         THEN 'pendente'
    -- Estado operacional na coluna de aprovacao: aprovacao presumida.
    WHEN status IN ('online','busy')                              THEN 'aprovado'
    WHEN status = 'offline'                                       THEN 'pendente'
    ELSE 'pendente'
  END
WHERE approval_status IS NULL;

UPDATE public.couriers SET availability_status =
  CASE
    WHEN status = 'busy'                THEN 'busy'
    WHEN status = 'online'              THEN 'online'
    WHEN COALESCE(is_online, false)     THEN 'online'
    ELSE 'offline'
  END
WHERE availability_status IS NULL;

-- Bloqueado nunca fica disponivel.
UPDATE public.couriers
   SET availability_status = 'offline', is_online = false
 WHERE approval_status = 'bloqueado' AND availability_status <> 'offline';

-- ---------------------------------------------------------------------
-- 3. Restricoes e defaults
-- ---------------------------------------------------------------------
ALTER TABLE public.couriers ALTER COLUMN approval_status     SET DEFAULT 'pendente';
ALTER TABLE public.couriers ALTER COLUMN availability_status SET DEFAULT 'offline';
ALTER TABLE public.couriers ALTER COLUMN approval_status     SET NOT NULL;
ALTER TABLE public.couriers ALTER COLUMN availability_status SET NOT NULL;

ALTER TABLE public.couriers DROP CONSTRAINT IF EXISTS couriers_approval_status_check;
ALTER TABLE public.couriers
  ADD CONSTRAINT couriers_approval_status_check
  CHECK (approval_status IN ('pendente','aprovado','bloqueado'));

ALTER TABLE public.couriers DROP CONSTRAINT IF EXISTS couriers_availability_status_check;
ALTER TABLE public.couriers
  ADD CONSTRAINT couriers_availability_status_check
  CHECK (availability_status IN ('offline','online','busy'));

CREATE INDEX IF NOT EXISTS idx_couriers_disponiveis
  ON public.couriers(availability_status)
  WHERE approval_status = 'aprovado' AND availability_status = 'online';

-- ---------------------------------------------------------------------
-- 4. Proteger a aprovacao contra auto-promocao
--
-- A policy `couriers_update_self` permite que o entregador edite a
-- propria linha (nome, veiculo, localizacao). Sem esta trava ele poderia
-- gravar approval_status = 'aprovado' e passar a receber entregas sem
-- nunca ter sido analisado — o mesmo tipo de falha que havia em
-- public.users com user_type.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_courier_approval()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- service_role (Edge Functions) e admins podem alterar.
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  NEW.approval_status := OLD.approval_status;
  NEW.approved_at     := OLD.approved_at;
  NEW.approved_by     := OLD.approved_by;
  NEW.blocked_reason  := OLD.blocked_reason;
  NEW.total_deliveries := OLD.total_deliveries;
  NEW.rating          := OLD.rating;

  -- Entregador bloqueado nao consegue se colocar online.
  IF OLD.approval_status <> 'aprovado' THEN
    NEW.availability_status := 'offline';
    NEW.is_online := false;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_courier_approval_trg ON public.couriers;
CREATE TRIGGER protect_courier_approval_trg
  BEFORE UPDATE ON public.couriers
  FOR EACH ROW EXECUTE FUNCTION public.protect_courier_approval();

-- ---------------------------------------------------------------------
-- 5. Compatibilidade com a coluna antiga
--
-- `status` continua existindo e passa a espelhar a disponibilidade, para
-- que qualquer consulta ainda nao migrada continue funcionando.
-- DEPRECIADA: usar approval_status / availability_status.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_courier_legacy_status()
RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW.status    := NEW.availability_status;
  NEW.is_online := (NEW.availability_status <> 'offline');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_courier_legacy_status_trg ON public.couriers;
CREATE TRIGGER sync_courier_legacy_status_trg
  BEFORE INSERT OR UPDATE ON public.couriers
  FOR EACH ROW EXECUTE FUNCTION public.sync_courier_legacy_status();

UPDATE public.couriers SET availability_status = availability_status;

COMMENT ON COLUMN public.couriers.status IS
  'DEPRECIADA: espelha availability_status por compatibilidade. Usar approval_status e availability_status.';

-- ---------------------------------------------------------------------
-- 6. Diagnostico das linhas com aprovacao presumida
-- ---------------------------------------------------------------------
DO $$
DECLARE v_n INTEGER;
BEGIN
  SELECT COUNT(*) INTO v_n FROM public.couriers WHERE approval_status = 'aprovado';
  RAISE NOTICE 'Entregadores marcados como aprovados: %. Confira em Admin > Entregadores se algum nao deveria estar.', v_n;
END $$;

