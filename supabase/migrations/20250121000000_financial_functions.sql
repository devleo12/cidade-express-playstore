-- =====================================================================
-- 20250121 — Funcoes financeiras e RPCs faltantes
--
-- AUDITORIA: o codigo chama 9 funcoes via supabase.rpc() que nunca foram
-- definidas. Todas falhavam silenciosamente em runtime:
--   debit_wallet_for_withdrawal, refund_wallet_on_withdrawal_failure,
--   increment_wallet_balance, increment_courier_deliveries,
--   update_fraud_score, get_user_risk_status, reset_fraud_score,
--   validate_coupon, use_coupon
--
-- Alem disso o split financeiro era feito em JavaScript com
-- read-modify-write no saldo (`balance: saldoLido + valor`), o que perde
-- creditos concorrentes e creditava duas vezes quando o Asaas reenviava o
-- webhook. Aqui ele vira uma funcao SQL transacional e idempotente.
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
  FOREACH v_nome IN ARRAY ARRAY['ensure_wallet',
      'increment_wallet_balance',
      'debit_wallet_for_withdrawal',
      'refund_wallet_on_withdrawal_failure',
      'process_order_split',
      'credit_courier_for_order',
      'increment_courier_deliveries',
      'update_fraud_score',
      'get_user_risk_status',
      'reset_fraud_score',
      'validate_coupon',
      'use_coupon',
      'handle_new_user_profile',
      'log_order_status_change',
      'touch_updated_at']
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
-- Helpers de carteira
-- ---------------------------------------------------------------------

-- Garante a existencia da carteira e devolve o id (sem race: ON CONFLICT).
CREATE OR REPLACE FUNCTION public.ensure_wallet(p_user_id UUID)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_id UUID;
BEGIN
  INSERT INTO public.wallets (user_id, balance)
  VALUES (p_user_id, 0)
  ON CONFLICT (user_id) DO UPDATE SET updated_at = NOW()
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Credito atomico. O UPDATE ... SET balance = balance + x roda no banco,
-- entao creditos simultaneos nao se sobrescrevem.
CREATE OR REPLACE FUNCTION public.increment_wallet_balance(
  wallet_id_param UUID,
  amount_param    NUMERIC
) RETURNS NUMERIC
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_balance NUMERIC;
BEGIN
  IF amount_param <= 0 THEN
    RAISE EXCEPTION 'Valor de credito deve ser positivo (recebido: %)', amount_param;
  END IF;

  UPDATE public.wallets
     SET balance = balance + amount_param, updated_at = NOW()
   WHERE id = wallet_id_param
  RETURNING balance INTO v_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Carteira % nao encontrada', wallet_id_param;
  END IF;

  RETURN v_balance;
END;
$$;

-- Debito de saque. Trava a linha (FOR UPDATE) e confere o saldo dentro da
-- mesma transacao — a versao em JS conferia o saldo lido antes, o que
-- permitia dois saques concorrentes passarem pela mesma verificacao.
CREATE OR REPLACE FUNCTION public.debit_wallet_for_withdrawal(
  wallet_id_param UUID,
  amount_param    NUMERIC
) RETURNS NUMERIC
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_balance NUMERIC;
BEGIN
  IF amount_param <= 0 THEN
    RAISE EXCEPTION 'Valor de saque deve ser positivo';
  END IF;

  SELECT balance INTO v_balance
    FROM public.wallets WHERE id = wallet_id_param FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Carteira % nao encontrada', wallet_id_param;
  END IF;

  IF v_balance < amount_param THEN
    RAISE EXCEPTION 'Saldo insuficiente: disponivel %, solicitado %', v_balance, amount_param;
  END IF;

  UPDATE public.wallets
     SET balance = balance - amount_param, updated_at = NOW()
   WHERE id = wallet_id_param
  RETURNING balance INTO v_balance;

  RETURN v_balance;
END;
$$;

-- Estorno quando o Asaas recusa a transferencia.
CREATE OR REPLACE FUNCTION public.refund_wallet_on_withdrawal_failure(
  wallet_id_param UUID,
  amount_param    NUMERIC
) RETURNS NUMERIC
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  RETURN public.increment_wallet_balance(wallet_id_param, amount_param);
END;
$$;

-- ---------------------------------------------------------------------
-- SPLIT FINANCEIRO — transacional e idempotente
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_order_split(
  p_order_id    UUID,
  p_paid_amount NUMERIC DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order          RECORD;
  v_settings       RECORD;
  v_company_owner  UUID;
  v_courier_user   UUID;
  v_products_amt   NUMERIC;
  v_platform_fee   NUMERIC;
  v_company_amount NUMERIC;
  v_courier_amount NUMERIC;
  v_wallet_id      UUID;
BEGIN
  SELECT id, company_id, courier_id, total_price, delivery_fee
    INTO v_order
    FROM public.orders WHERE id = p_order_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido % nao encontrado', p_order_id;
  END IF;

  -- Idempotencia: platform_fees.order_id e UNIQUE. Se ja existe, o split
  -- ja rodou para este pedido e nada e creditado de novo.
  IF EXISTS (SELECT 1 FROM public.platform_fees WHERE order_id = p_order_id) THEN
    RETURN jsonb_build_object('status', 'already_processed', 'order_id', p_order_id);
  END IF;

  -- Conferencia de valor: o valor pago no gateway precisa bater com o
  -- total do pedido (tolerancia de 1 centavo para arredondamento).
  IF p_paid_amount IS NOT NULL AND ABS(p_paid_amount - v_order.total_price) > 0.01 THEN
    RAISE EXCEPTION 'Valor pago (%) diverge do total do pedido (%)',
      p_paid_amount, v_order.total_price;
  END IF;

  SELECT platform_fee_percent, courier_fee_percent
    INTO v_settings
    FROM public.platform_settings LIMIT 1;

  v_products_amt   := GREATEST(COALESCE(v_order.total_price,0) - COALESCE(v_order.delivery_fee,0), 0);
  v_platform_fee   := ROUND(v_products_amt * (COALESCE(v_settings.platform_fee_percent, 10) / 100.0), 2);
  v_company_amount := ROUND(v_products_amt - v_platform_fee, 2);
  v_courier_amount := ROUND(COALESCE(v_order.delivery_fee,0)
                            * (COALESCE(v_settings.courier_fee_percent, 100) / 100.0), 2);

  INSERT INTO public.platform_fees (order_id, valor_plataforma, valor_empresa, valor_entregador)
  VALUES (p_order_id, v_platform_fee, v_company_amount, v_courier_amount);

  -- Credito da empresa
  SELECT owner_id INTO v_company_owner FROM public.companies WHERE id = v_order.company_id;
  IF v_company_owner IS NOT NULL AND v_company_amount > 0 THEN
    v_wallet_id := public.ensure_wallet(v_company_owner);
    PERFORM public.increment_wallet_balance(v_wallet_id, v_company_amount);
    INSERT INTO public.wallet_transactions (wallet_id, type, amount, description, order_id, status)
    VALUES (v_wallet_id, 'credit', v_company_amount,
            'Pedido #' || LEFT(p_order_id::text, 8), p_order_id, 'completed');
  END IF;

  -- Credito do entregador, quando ja atribuido.
  -- `orders.courier_id` referencia couriers(id).
  IF v_order.courier_id IS NOT NULL AND v_courier_amount > 0 THEN
    SELECT user_id INTO v_courier_user FROM public.couriers WHERE id = v_order.courier_id;
    IF v_courier_user IS NOT NULL THEN
      v_wallet_id := public.ensure_wallet(v_courier_user);
      PERFORM public.increment_wallet_balance(v_wallet_id, v_courier_amount);
      INSERT INTO public.wallet_transactions (wallet_id, type, amount, description, order_id, status)
      VALUES (v_wallet_id, 'credit', v_courier_amount,
              'Taxa de entrega — Pedido #' || LEFT(p_order_id::text, 8), p_order_id, 'completed');
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'status', 'processed',
    'order_id', p_order_id,
    'plataforma', v_platform_fee,
    'empresa', v_company_amount,
    'entregador', v_courier_amount
  );
END;
$$;

-- Credita o entregador na conclusao apenas se ainda nao houver lancamento
-- para o pedido. Cobre o caso do entregador ser atribuido depois do
-- pagamento ter sido confirmado (quando o split rodou sem courier_id).
CREATE OR REPLACE FUNCTION public.credit_courier_for_order(p_order_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order        RECORD;
  v_courier_user UUID;
  v_amount       NUMERIC;
  v_wallet_id    UUID;
BEGIN
  SELECT o.id, o.courier_id, o.delivery_fee, c.user_id AS courier_user
    INTO v_order
    FROM public.orders o
    LEFT JOIN public.couriers c ON c.id = o.courier_id
   WHERE o.id = p_order_id
   FOR UPDATE OF o;

  IF NOT FOUND OR v_order.courier_id IS NULL THEN
    RETURN jsonb_build_object('status', 'no_courier');
  END IF;

  v_courier_user := v_order.courier_user;
  IF v_courier_user IS NULL THEN
    RETURN jsonb_build_object('status', 'courier_without_user');
  END IF;

  v_wallet_id := public.ensure_wallet(v_courier_user);

  -- Ja existe credito de entrega para este pedido nesta carteira?
  IF EXISTS (
    SELECT 1 FROM public.wallet_transactions
     WHERE order_id = p_order_id AND wallet_id = v_wallet_id AND type = 'credit'
  ) THEN
    RETURN jsonb_build_object('status', 'already_credited');
  END IF;

  SELECT ROUND(COALESCE(v_order.delivery_fee,0)
               * (COALESCE(ps.courier_fee_percent, 100) / 100.0), 2)
    INTO v_amount
    FROM public.platform_settings ps LIMIT 1;

  IF COALESCE(v_amount, 0) <= 0 THEN
    RETURN jsonb_build_object('status', 'zero_amount');
  END IF;

  PERFORM public.increment_wallet_balance(v_wallet_id, v_amount);
  INSERT INTO public.wallet_transactions (wallet_id, type, amount, description, order_id, status)
  VALUES (v_wallet_id, 'credit', v_amount,
          'Taxa de entrega — Pedido #' || LEFT(p_order_id::text, 8), p_order_id, 'completed');

  RETURN jsonb_build_object('status', 'credited', 'amount', v_amount);
END;
$$;

-- ---------------------------------------------------------------------
-- ENTREGADORES
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.increment_courier_deliveries(courier_id_param UUID)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_total INTEGER;
BEGIN
  UPDATE public.couriers
     SET total_deliveries = COALESCE(total_deliveries, 0) + 1, updated_at = NOW()
   WHERE id = courier_id_param
  RETURNING total_deliveries INTO v_total;
  RETURN COALESCE(v_total, 0);
END;
$$;

-- ---------------------------------------------------------------------
-- ANTIFRAUDE
-- ---------------------------------------------------------------------
-- Parametros conforme a chamada em fraudService: p_user_id, p_event_type,
-- p_description, p_metadata. O peso de cada evento fica aqui no servidor —
-- se viesse do cliente, bastaria mandar score_delta = 0 para nunca subir.
CREATE OR REPLACE FUNCTION public.update_fraud_score(
  p_user_id     UUID,
  p_event_type  TEXT,
  p_description TEXT  DEFAULT NULL,
  p_metadata    JSONB DEFAULT '{}'::jsonb
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_delta INTEGER;
  v_score INTEGER;
  v_level TEXT;
BEGIN
  v_delta := CASE p_event_type
    WHEN 'duplicate_biometric'  THEN 60
    WHEN 'duplicate_cpf'        THEN 50
    WHEN 'blocked_device'       THEN 40
    WHEN 'impossible_travel'    THEN 30
    WHEN 'multiple_accounts'    THEN 25
    WHEN 'state_mismatch'       THEN 15
    WHEN 'new_device'           THEN 10
    WHEN 'code_verification'    THEN 2
    WHEN 'manual_review'        THEN 20
    ELSE 5
  END;

  INSERT INTO public.profiles (id, fraud_score)
  VALUES (p_user_id, LEAST(100, v_delta))
  ON CONFLICT (id) DO UPDATE
    SET fraud_score = GREATEST(0, LEAST(100, COALESCE(public.profiles.fraud_score, 0) + v_delta)),
        updated_at  = NOW()
  RETURNING fraud_score INTO v_score;

  v_level := CASE
    WHEN v_score >= 80 THEN 'blocked'
    WHEN v_score >= 50 THEN 'high'
    WHEN v_score >= 25 THEN 'medium'
    ELSE 'low'
  END;

  UPDATE public.profiles
     SET risk_level = v_level,
         fraud_flag = (v_level IN ('high','blocked'))
   WHERE id = p_user_id;

  INSERT INTO public.fraud_events (user_id, event_type, description, score_delta, metadata)
  VALUES (p_user_id, p_event_type, p_description, v_delta, COALESCE(p_metadata, '{}'::jsonb));

  RETURN jsonb_build_object('fraud_score', v_score, 'risk_level', v_level, 'score_delta', v_delta);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_risk_status(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_row RECORD;
BEGIN
  SELECT COALESCE(fraud_score,0) AS fraud_score,
         COALESCE(risk_level,'low') AS risk_level,
         COALESCE(fraud_flag,false) AS fraud_flag,
         COALESCE(requires_biometric,false) AS requires_biometric
    INTO v_row
    FROM public.profiles WHERE id = p_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('fraud_score', 0, 'risk_level', 'low',
                              'fraud_flag', false, 'requires_biometric', false,
                              'is_blocked', false);
  END IF;

  RETURN jsonb_build_object(
    'fraud_score', v_row.fraud_score,
    'risk_level', v_row.risk_level,
    'fraud_flag', v_row.fraud_flag,
    'requires_biometric', v_row.requires_biometric,
    'is_blocked', v_row.risk_level = 'blocked'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_fraud_score(
  p_user_id  UUID,
  p_admin_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- Zerar score e decisao administrativa. p_admin_id serve para registro:
  -- quem autoriza e sempre o usuario autenticado, nunca o id enviado.
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem zerar o score de fraude';
  END IF;

  UPDATE public.profiles
     SET fraud_score = 0, risk_level = 'low', fraud_flag = false,
         fraud_reason = NULL, updated_at = NOW()
   WHERE id = p_user_id;

  INSERT INTO public.fraud_events (user_id, event_type, description, score_delta, metadata)
  VALUES (p_user_id, 'score_reset', 'Score zerado por administrador', 0,
          jsonb_build_object('admin_id', COALESCE(p_admin_id, auth.uid())));

  RETURN jsonb_build_object('fraud_score', 0, 'risk_level', 'low');
END;
$$;

-- ---------------------------------------------------------------------
-- CUPONS
-- ---------------------------------------------------------------------
-- ---------------------------------------------------------------------
-- NORMALIZACAO DO SCHEMA DE CUPONS
--
-- A migration 20250104 do repositorio criou `coupons.active`, mas o codigo
-- da aplicacao (couponService) usa `is_active`, `max_uses`, `uses_per_user`,
-- `start_date`, `end_date` e `company_id` — colunas que so existem nas bases
-- alteradas manualmente. As duas versoes do schema convivem por ai.
--
-- Aqui as duas convergem para o vocabulario que o codigo usa.
-- ---------------------------------------------------------------------
DO $coupons$
BEGIN
  -- 'active' -> 'is_active' quando so a antiga existir.
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema='public' AND table_name='coupons' AND column_name='active')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema='public' AND table_name='coupons' AND column_name='is_active')
  THEN
    ALTER TABLE public.coupons RENAME COLUMN active TO is_active;
    RAISE NOTICE 'coupons.active renomeada para is_active';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Normalizacao de coupons: %', SQLERRM;
END $coupons$;

ALTER TABLE public.coupons
  ADD COLUMN IF NOT EXISTS is_active          BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS description        TEXT,
  ADD COLUMN IF NOT EXISTS min_order_value    NUMERIC(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_discount_value NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS start_date         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS end_date           TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS max_uses           INTEGER,
  ADD COLUMN IF NOT EXISTS uses_per_user      INTEGER DEFAULT 1,
  ADD COLUMN IF NOT EXISTS usage_count        INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS company_id         UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- Bases antigas usavam expires_at; migra para end_date sem perder o valor.
DO $exp$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema='public' AND table_name='coupons' AND column_name='expires_at')
  THEN
    EXECUTE 'UPDATE public.coupons SET end_date = COALESCE(end_date, expires_at)';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema='public' AND table_name='coupons' AND column_name='usage_limit')
  THEN
    EXECUTE 'UPDATE public.coupons SET max_uses = COALESCE(max_uses, usage_limit)';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Migracao de colunas legadas de coupons: %', SQLERRM;
END $exp$;

-- A funcao apply_coupon (20250104) referencia `active` e nao e usada por
-- nenhuma tela. Removida para nao quebrar em runtime.
DROP FUNCTION IF EXISTS public.apply_coupon(TEXT, NUMERIC) CASCADE;

-- Nomes dos parametros seguem exatamente o que couponService envia na
-- chamada RPC (p_code, p_user_id, p_order_value, p_company_id). Argumentos
-- nomeados sao resolvidos pelo nome: qualquer divergencia faz o Postgres
-- responder "function does not exist".
CREATE OR REPLACE FUNCTION public.validate_coupon(
  p_code       TEXT,
  p_user_id    UUID,
  p_order_value NUMERIC DEFAULT 0,
  p_company_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_coupon   RECORD;
  v_usos     INTEGER;
  v_discount NUMERIC;
BEGIN
  SELECT * INTO v_coupon FROM public.coupons
   WHERE UPPER(code) = UPPER(BTRIM(p_code)) LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom inexistente');
  END IF;

  IF COALESCE(v_coupon.is_active, true) = false THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom inativo');
  END IF;

  IF v_coupon.start_date IS NOT NULL AND v_coupon.start_date > NOW() THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom ainda nao esta valido');
  END IF;

  IF v_coupon.end_date IS NOT NULL AND v_coupon.end_date < NOW() THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom expirado');
  END IF;

  -- Cupom de loja especifica nao vale em outra loja.
  IF v_coupon.company_id IS NOT NULL
     AND p_company_id IS NOT NULL
     AND v_coupon.company_id <> p_company_id THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom nao valido para esta loja');
  END IF;

  IF COALESCE(v_coupon.min_order_value, 0) > 0 AND p_order_value < v_coupon.min_order_value THEN
    RETURN jsonb_build_object('valid', false,
      'reason', 'Pedido minimo de R$ ' || TO_CHAR(v_coupon.min_order_value, 'FM999999990.00'));
  END IF;

  -- Limite global de usos.
  IF v_coupon.max_uses IS NOT NULL
     AND COALESCE(v_coupon.usage_count, 0) >= v_coupon.max_uses THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Cupom atingiu o limite de uso');
  END IF;

  -- Limite por usuario.
  SELECT COUNT(*) INTO v_usos
    FROM public.coupon_usages
   WHERE coupon_id = v_coupon.id AND user_id = p_user_id;

  IF v_usos >= COALESCE(v_coupon.uses_per_user, 1) THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Voce ja utilizou este cupom');
  END IF;

  v_discount := CASE
    WHEN v_coupon.discount_type = 'percent'
      THEN ROUND(p_order_value * (v_coupon.discount_value / 100.0), 2)
    ELSE LEAST(v_coupon.discount_value, p_order_value)
  END;

  -- Teto de desconto, quando configurado.
  IF v_coupon.max_discount_value IS NOT NULL THEN
    v_discount := LEAST(v_discount, v_coupon.max_discount_value);
  END IF;

  -- Desconto nunca supera o subtotal.
  v_discount := LEAST(GREATEST(v_discount, 0), p_order_value);

  RETURN jsonb_build_object(
    'valid', true, 'coupon_id', v_coupon.id,
    'discount', v_discount, 'discount_type', v_coupon.discount_type
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.use_coupon(
  p_coupon_id UUID,
  p_user_id   UUID,
  p_order_id  UUID DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.coupon_usages (coupon_id, user_id, order_id)
  VALUES (p_coupon_id, p_user_id, p_order_id)
  ON CONFLICT DO NOTHING;

  -- Contador incrementado no banco, nao em JS.
  UPDATE public.coupons
     SET usage_count = COALESCE(usage_count, 0) + 1
   WHERE id = p_coupon_id;
END;
$$;

-- ---------------------------------------------------------------------
-- TRIGGERS DE APOIO
-- ---------------------------------------------------------------------

-- Cria o perfil junto com o usuario — o codigo assume que profiles existe.
-- Garante as colunas lidas pelo gatilho abaixo.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS cpf   TEXT,
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS name  TEXT;

CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, first_name, phone, cpf)
  VALUES (
    NEW.id,
    NEW.email,
    split_part(COALESCE(NEW.name, ''), ' ', 1),
    NEW.phone,
    NEW.cpf
  )
  ON CONFLICT (id) DO NOTHING;

  PERFORM public.ensure_wallet(NEW.id);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Um perfil/carteira que falha nao pode impedir o cadastro do usuario.
  RAISE WARNING 'handle_new_user_profile falhou para %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_user_created_profile ON public.users;
CREATE TRIGGER on_user_created_profile
  AFTER INSERT ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_profile();

-- Registra cada mudanca de status do pedido.
CREATE OR REPLACE FUNCTION public.log_order_status_change()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.order_status_history (order_id, status, changed_by)
    VALUES (NEW.id, NEW.status, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_order_status_change ON public.orders;
CREATE TRIGGER on_order_status_change
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.log_order_status_change();

-- updated_at automatico.
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$;

-- ---------------------------------------------------------------------
-- Gatilho de updated_at.
--
-- CUIDADO: o gatilho faz `NEW.updated_at = NOW()`. Se a tabela nao tiver
-- essa coluna, TODO UPDATE nela passa a falhar com
-- `record "new" has no field "updated_at"` (42703) — inclusive updates que
-- nada tem a ver com esta migration.
--
-- Por isso a coluna e garantida antes, e o gatilho so e criado se a tabela
-- existir e realmente tiver a coluna.
-- ---------------------------------------------------------------------
DO $touch$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','companies','products','couriers','orders',
                           'wallets','payments','withdrawals','profiles',
                           'deliveries','addresses','support_tickets',
                           'platform_settings','order_items','coupons']
  LOOP
    -- Tabela existe?
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables
                    WHERE table_schema='public' AND table_name=t) THEN
      RAISE NOTICE 'touch_updated_at: tabela % nao existe, ignorada', t;
      CONTINUE;
    END IF;

    -- Garante a coluna.
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema='public' AND table_name=t
                      AND column_name='updated_at') THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD COLUMN updated_at TIMESTAMPTZ DEFAULT NOW()', t);
      RAISE NOTICE 'Coluna updated_at criada em public.%', t;
    END IF;

    EXECUTE format('DROP TRIGGER IF EXISTS touch_%1$s ON public.%1$s', t);
    EXECUTE format(
      'CREATE TRIGGER touch_%1$s BEFORE UPDATE ON public.%1$s
       FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()', t);
  END LOOP;
END $touch$;

-- Remove gatilhos touch_* orfaos: criados por uma execucao anterior desta
-- migration em tabelas sem updated_at, eles quebram qualquer UPDATE.
DO $cleanup$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT c.relname AS tabela, tg.tgname AS gatilho
      FROM pg_trigger tg
      JOIN pg_class c ON c.oid = tg.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND tg.tgname LIKE 'touch\_%'
       AND NOT tg.tgisinternal
       AND NOT EXISTS (
         SELECT 1 FROM information_schema.columns col
          WHERE col.table_schema='public' AND col.table_name=c.relname
            AND col.column_name='updated_at')
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', r.gatilho, r.tabela);
    RAISE WARNING 'Gatilho orfao removido: %.% (tabela sem updated_at)', r.tabela, r.gatilho;
  END LOOP;
END $cleanup$;

-- ---------------------------------------------------------------------
-- PERMISSOES
-- As funcoes rodam como SECURITY DEFINER; as que movem dinheiro so podem
-- ser chamadas pelo service_role (Edge Functions), nunca pelo cliente.
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.increment_wallet_balance(UUID, NUMERIC)          FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.debit_wallet_for_withdrawal(UUID, NUMERIC)       FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.refund_wallet_on_withdrawal_failure(UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.process_order_split(UUID, NUMERIC)               FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.credit_courier_for_order(UUID)                   FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.ensure_wallet(UUID)                              FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.increment_courier_deliveries(UUID)               FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_user_risk_status(UUID)             TO authenticated;
GRANT EXECUTE ON FUNCTION public.validate_coupon(TEXT, UUID, NUMERIC, UUID) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.use_coupon(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_fraud_score(UUID, UUID)          TO authenticated;

