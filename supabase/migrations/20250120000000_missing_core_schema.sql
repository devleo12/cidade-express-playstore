-- =====================================================================
-- 20250120 — Schema faltante
--
-- AUDITORIA: o codigo da aplicacao consulta ~20 tabelas que nunca foram
-- criadas por nenhuma migration do repositorio. Numa base nova, todo o
-- modulo financeiro (carteira, pagamentos, saques), o de avaliacoes,
-- suporte, antifraude e enderecos falha com "relation does not exist".
--
-- Esta migration cria essas tabelas. E idempotente (IF NOT EXISTS) e pode
-- ser rodada sobre uma base que ja tenha parte dos objetos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Helper: cria indice unico sem abortar a migration.
--
-- Varias destas tabelas ja podem existir na base com dados duplicados.
-- Em vez de a migration inteira falhar num CREATE UNIQUE INDEX, cada caso
-- e reportado como NOTICE com o nome da tabela, para ser tratado depois
-- com scripts/check-duplicates.sql.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.try_create_unique_index(
  p_index TEXT, p_ddl TEXT
) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_ddl;
EXCEPTION
  WHEN unique_violation THEN
    RAISE WARNING 'Indice % nao criado: ja existem linhas duplicadas. Rode scripts/check-duplicates.sql, resolva e crie o indice manualmente.', p_index;
  WHEN OTHERS THEN
    RAISE WARNING 'Indice % nao criado: %', p_index, SQLERRM;
END $$;

-- ---------------------------------------------------------------------
-- PERFIS (dados de cadastro estendidos, 1:1 com users)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id                      UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  first_name              TEXT,
  last_name               TEXT,
  email                   TEXT,
  phone                   TEXT,
  cpf                     TEXT,
  postal_code             TEXT,
  address                 TEXT,
  address_number          TEXT,
  address_complement      TEXT,
  neighborhood            TEXT,
  city                    TEXT,
  state                   TEXT,
  avatar_url              TEXT,
  -- Antifraude / biometria
  biometric_provider_id   TEXT,
  biometric_status        TEXT DEFAULT 'pending'
                            CHECK (biometric_status IN ('pending','approved','rejected')),
  requires_biometric      BOOLEAN DEFAULT false,
  fraud_flag              BOOLEAN DEFAULT false,
  fraud_reason            TEXT,
  fraud_score             INTEGER DEFAULT 0 CHECK (fraud_score BETWEEN 0 AND 100),
  risk_level              TEXT DEFAULT 'low' CHECK (risk_level IN ('low','medium','high','blocked')),
  created_at              TIMESTAMPTZ DEFAULT NOW(),
  updated_at              TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_profiles_cpf ON public.profiles(cpf);
CREATE INDEX IF NOT EXISTS idx_profiles_biometric ON public.profiles(biometric_provider_id);

-- ---------------------------------------------------------------------
-- ENDERECOS DE ENTREGA
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.addresses (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  label        TEXT NOT NULL DEFAULT 'Casa',
  address      TEXT NOT NULL,
  number       TEXT,
  complement   TEXT,
  neighborhood TEXT,
  city         TEXT NOT NULL,
  state        TEXT,
  cep          TEXT,
  latitude     DOUBLE PRECISION,
  longitude    DOUBLE PRECISION,
  is_default   BOOLEAN DEFAULT false,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_addresses_user ON public.addresses(user_id);
-- Apenas um endereco padrao por usuario.
SELECT public.try_create_unique_index('idx_addresses_one_default',
  $idx$CREATE UNIQUE INDEX IF NOT EXISTS idx_addresses_one_default ON public.addresses(user_id) WHERE is_default;$idx$);

-- ---------------------------------------------------------------------
-- CONFIGURACOES DA PLATAFORMA
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_settings (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_name        TEXT NOT NULL DEFAULT 'Cidade Express',
  main_city            TEXT DEFAULT '',
  base_delivery_fee    NUMERIC(10,2) NOT NULL DEFAULT 3.99 CHECK (base_delivery_fee >= 0),
  platform_fee_percent NUMERIC(5,2)  NOT NULL DEFAULT 10  CHECK (platform_fee_percent BETWEEN 0 AND 100),
  courier_fee_percent  NUMERIC(5,2)  NOT NULL DEFAULT 100 CHECK (courier_fee_percent  BETWEEN 0 AND 100),
  created_at           TIMESTAMPTZ DEFAULT NOW(),
  updated_at           TIMESTAMPTZ DEFAULT NOW()
);
-- ---------------------------------------------------------------------
-- Linha unica de configuracao.
--
-- O codigo le esta tabela com `.limit(1)` sem ORDER BY. Com mais de uma
-- linha, o Postgres pode devolver linhas diferentes a cada consulta — as
-- comissoes da plataforma variariam de pedido para pedido sem explicacao.
-- O indice unico impede que isso volte a acontecer.
--
-- Antes de cria-lo, consolida eventuais duplicatas mantendo a linha
-- editada mais recentemente (a que o admin configurou pelo painel).
-- As demais sao movidas para platform_settings_backup, nao apagadas.
-- ---------------------------------------------------------------------
DO $$
DECLARE
  v_keep  UUID;
  v_extra INTEGER;
BEGIN
  SELECT COUNT(*) - 1 INTO v_extra FROM public.platform_settings;
  IF COALESCE(v_extra, 0) <= 0 THEN
    RETURN; -- zero ou uma linha: nada a consolidar
  END IF;

  SELECT id INTO v_keep
    FROM public.platform_settings
   ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST
   LIMIT 1;

  CREATE TABLE IF NOT EXISTS public.platform_settings_backup
    (LIKE public.platform_settings INCLUDING DEFAULTS);

  INSERT INTO public.platform_settings_backup
  SELECT * FROM public.platform_settings WHERE id <> v_keep;

  DELETE FROM public.platform_settings WHERE id <> v_keep;

  RAISE NOTICE 'platform_settings: % linha(s) duplicada(s) movida(s) para platform_settings_backup. Mantida: %',
    v_extra, v_keep;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_settings_singleton
  ON public.platform_settings((id IS NOT NULL));

-- ---------------------------------------------------------------------
-- CARTEIRA
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.wallets (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  -- NUMERIC, nao FLOAT: dinheiro em ponto flutuante acumula erro de centavos.
  balance    NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.wallet_transactions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id    UUID NOT NULL REFERENCES public.wallets(id) ON DELETE CASCADE,
  type         TEXT NOT NULL CHECK (type IN ('credit','debit')),
  amount       NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  description  TEXT,
  order_id     UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  status       TEXT NOT NULL DEFAULT 'completed'
                 CHECK (status IN ('pending','completed','failed','reversed')),
  created_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_wallet ON public.wallet_transactions(wallet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_order  ON public.wallet_transactions(order_id);

-- ---------------------------------------------------------------------
-- PAGAMENTOS
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id             UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  client_id            UUID REFERENCES public.users(id) ON DELETE SET NULL,
  gateway              TEXT NOT NULL DEFAULT 'asaas',
  gateway_payment_id   TEXT,
  gateway_customer_id  TEXT,
  amount               NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  status               TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending','confirmed','paid','refunded','cancelled','overdue','failed')),
  payment_method       TEXT,
  billing_type         TEXT,
  pix_qr_code          TEXT,
  pix_qr_code_image    TEXT,
  pix_expiration_date  TIMESTAMPTZ,
  credit_card_token    TEXT,
  created_at           TIMESTAMPTZ DEFAULT NOW(),
  updated_at           TIMESTAMPTZ DEFAULT NOW()
);
-- Um pagamento ativo por pedido — evita cobrar o mesmo pedido duas vezes.
SELECT public.try_create_unique_index('idx_payments_order',
  $idx$CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_order ON public.payments(order_id);$idx$);
SELECT public.try_create_unique_index('idx_payments_gateway_id',
  $idx$CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_gateway_id ON public.payments(gateway_payment_id) WHERE gateway_payment_id IS NOT NULL;$idx$);

-- ---------------------------------------------------------------------
-- SAQUES
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.withdrawals (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  wallet_id           UUID REFERENCES public.wallets(id) ON DELETE SET NULL,
  amount              NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','approved','processing','completed','rejected','failed')),
  user_type           TEXT,
  pix_key             TEXT,
  pix_key_type        TEXT CHECK (pix_key_type IN ('cpf','cnpj','email','phone','random')),
  gateway_transfer_id TEXT,
  failure_reason      TEXT,
  rejection_reason    TEXT,
  notes               TEXT,
  requested_at        TIMESTAMPTZ DEFAULT NOW(),
  processed_at        TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ,
  processed_by        UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_withdrawals_user   ON public.withdrawals(user_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON public.withdrawals(status);
SELECT public.try_create_unique_index('idx_withdrawals_transfer',
  $idx$CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_transfer ON public.withdrawals(gateway_transfer_id) WHERE gateway_transfer_id IS NOT NULL;$idx$);
-- Um saque em aberto por usuario por vez.
SELECT public.try_create_unique_index('idx_withdrawals_one_open',
  $idx$CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_one_open ON public.withdrawals(user_id) WHERE status IN ('pending','approved','processing');$idx$);

-- ---------------------------------------------------------------------
-- SPLIT / TAXAS
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_fees (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- UNIQUE e o que torna o split idempotente: o webhook do Asaas reenvia
  -- eventos e disparava o credito mais de uma vez.
  order_id         UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  valor_plataforma NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_empresa    NUMERIC(12,2) NOT NULL DEFAULT 0,
  valor_entregador NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ DEFAULT NOW()
);

-- ---------------------------------------------------------------------
-- ENTREGAS
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.deliveries (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id               UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  courier_id             UUID REFERENCES public.couriers(id) ON DELETE SET NULL,
  status                 TEXT NOT NULL DEFAULT 'assigned'
                           CHECK (status IN ('pending','assigned','picked_up','delivered','cancelled')),
  pickup_code            TEXT,
  delivery_code          TEXT,
  pickup_code_verified   BOOLEAN DEFAULT false,
  delivery_code_verified BOOLEAN DEFAULT false,
  pickup_time            TIMESTAMPTZ,
  delivered_time         TIMESTAMPTZ,
  valor_entrega          NUMERIC(12,2) DEFAULT 0,
  offer_count            INTEGER DEFAULT 0,
  last_offer_at          TIMESTAMPTZ,
  cancelled_at           TIMESTAMPTZ,
  cancelled_by           UUID REFERENCES public.users(id) ON DELETE SET NULL,
  cancellation_reason    TEXT,
  created_at             TIMESTAMPTZ DEFAULT NOW(),
  updated_at             TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_deliveries_courier ON public.deliveries(courier_id, status);

-- ---------------------------------------------------------------------
-- HISTORICO DE STATUS DO PEDIDO
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_status_history (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id   UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  status     TEXT NOT NULL,
  changed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  notes      TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_osh_order ON public.order_status_history(order_id, created_at);

-- ---------------------------------------------------------------------
-- AVALIACOES
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reviews (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  client_id      UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  company_id     UUID REFERENCES public.companies(id) ON DELETE CASCADE,
  courier_id     UUID REFERENCES public.couriers(id) ON DELETE SET NULL,
  company_rating SMALLINT CHECK (company_rating BETWEEN 1 AND 5),
  courier_rating SMALLINT CHECK (courier_rating BETWEEN 1 AND 5),
  comment        TEXT,
  created_at     TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reviews_company ON public.reviews(company_id);
CREATE INDEX IF NOT EXISTS idx_reviews_courier ON public.reviews(courier_id);

-- ---------------------------------------------------------------------
-- VARIACOES E ADICIONAIS DE PRODUTO
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_variations (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id       UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  price_adjustment NUMERIC(10,2) NOT NULL DEFAULT 0,
  is_available     BOOLEAN DEFAULT true,
  created_at       TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_variations_product ON public.product_variations(product_id);

CREATE TABLE IF NOT EXISTS public.product_addons (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id   UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  price        NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  is_available BOOLEAN DEFAULT true,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_addons_product ON public.product_addons(product_id);

-- ---------------------------------------------------------------------
-- SUPORTE
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.support_tickets (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  order_id   UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  subject    TEXT NOT NULL,
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'open'
               CHECK (status IN ('open','in_progress','resolved','closed')),
  priority   TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tickets_user   ON public.support_tickets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON public.support_tickets(status);

CREATE TABLE IF NOT EXISTS public.support_ticket_messages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id   UUID NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  sender_id   UUID REFERENCES public.users(id) ON DELETE SET NULL,
  sender_name TEXT,
  text        TEXT NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ticket_msgs ON public.support_ticket_messages(ticket_id, created_at);

-- ---------------------------------------------------------------------
-- ANTIFRAUDE
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fraud_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID REFERENCES public.users(id) ON DELETE CASCADE,
  event_type      TEXT NOT NULL,
  description     TEXT,
  score_delta     INTEGER DEFAULT 0,
  current_ip      TEXT,
  device_analysis JSONB,
  state_analysis  JSONB,
  travel_analysis JSONB,
  metadata        JSONB DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fraud_events_user ON public.fraud_events(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.fraud_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID REFERENCES public.users(id) ON DELETE CASCADE,
  event       TEXT NOT NULL,
  description TEXT,
  metadata    JSONB DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fraud_logs_user ON public.fraud_logs(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.user_sessions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  ip            TEXT,
  device_info   JSONB,
  city          TEXT,
  state         TEXT,
  latitude      DOUBLE PRECISION,
  longitude     DOUBLE PRECISION,
  is_suspicious BOOLEAN DEFAULT false,
  fraud_flags   JSONB DEFAULT '[]'::jsonb,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON public.user_sessions(user_id, created_at DESC);

-- ---------------------------------------------------------------------
-- USO DE CUPONS
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coupon_usages (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id UUID NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  order_id  UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  used_at   TIMESTAMPTZ DEFAULT NOW()
);
SELECT public.try_create_unique_index('idx_coupon_usage_unique',
  $idx$CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_usage_unique ON public.coupon_usages(coupon_id, user_id, order_id);$idx$);

-- ---------------------------------------------------------------------
-- EVENTOS DE WEBHOOK (idempotencia)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.webhook_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider     TEXT NOT NULL,
  -- UNIQUE: a segunda entrega do mesmo evento falha com 23505 e a Edge
  -- Function devolve 200 sem reprocessar.
  event_key    TEXT NOT NULL,
  payload      JSONB,
  processed_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (provider, event_key)
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_at ON public.webhook_events(processed_at DESC);

-- ---------------------------------------------------------------------
-- COLUNAS QUE FALTAVAM EM TABELAS EXISTENTES
-- ---------------------------------------------------------------------
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS payment_status  TEXT DEFAULT 'pending';
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS payment_method  TEXT DEFAULT 'pix';
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS pickup_code     TEXT;
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS delivery_code   TEXT;
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS notes           TEXT;
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS delivery_city   TEXT;
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS delivery_state  TEXT;
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS coupon_id       UUID;
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS cancelled_at    TIMESTAMPTZ;
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS cancelled_by    UUID REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.orders  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10,2) DEFAULT 0;

-- Indices que faltavam para as consultas mais frequentes do painel.
CREATE INDEX IF NOT EXISTS idx_orders_status_created  ON public.orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_company_status  ON public.orders(company_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_courier_status  ON public.orders(courier_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_payment_status  ON public.orders(payment_status);
-- Fila de entregas disponiveis.
CREATE INDEX IF NOT EXISTS idx_orders_waiting_courier
  ON public.orders(created_at) WHERE status = 'waiting_courier' AND courier_id IS NULL;

ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS variation_id UUID;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS addons       JSONB DEFAULT '[]'::jsonb;

ALTER TABLE public.users   ADD COLUMN IF NOT EXISTS cpf        TEXT;
ALTER TABLE public.users   ADD COLUMN IF NOT EXISTS city       TEXT;
ALTER TABLE public.users   ADD COLUMN IF NOT EXISTS state      TEXT;
ALTER TABLE public.users   ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE public.users   ADD COLUMN IF NOT EXISTS asaas_customer_id TEXT;

ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS state    TEXT;
-- ---------------------------------------------------------------------
-- companies.status
--
-- Vocabulario real da aplicacao: 'pendente' | 'aprovado' | 'bloqueado'.
-- So 'aprovado' aparece no catalogo para clientes (companyService).
--
-- A base ja tinha uma constraint `companies_status_check` criada fora do
-- repositorio, com este mesmo vocabulario. Ela e recriada aqui de forma
-- explicita para que o schema fique versionado e deterministico.
--
-- 'rejected' (ingles) era gravado pelo botao "Reprovar" do painel — valor
-- que a constraint recusava e para o qual a tela nao oferecia nenhuma acao,
-- deixando a empresa travada. Normalizado para 'bloqueado', que tem a acao
-- "Desbloquear" na interface.
-- ---------------------------------------------------------------------
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pendente';

ALTER TABLE public.companies DROP CONSTRAINT IF EXISTS companies_status_check;

UPDATE public.companies SET status = 'pendente'
 WHERE status IS NULL OR status IN ('pending','PENDING','Pendente');
UPDATE public.companies SET status = 'aprovado'
 WHERE status IN ('approved','active','ativo','APPROVED','Aprovado');
UPDATE public.companies SET status = 'bloqueado'
 WHERE status IN ('rejected','rejeitado','blocked','inativo','REJECTED','Bloqueado','Rejeitado');

DO $$
DECLARE v_invalidos TEXT;
BEGIN
  SELECT string_agg(DISTINCT status, ', ') INTO v_invalidos
    FROM public.companies
   WHERE status NOT IN ('pendente','aprovado','bloqueado');

  IF v_invalidos IS NOT NULL THEN
    RAISE WARNING 'companies_status_check nao aplicado. Valores fora do vocabulario: %', v_invalidos;
  ELSE
    ALTER TABLE public.companies
      ADD CONSTRAINT companies_status_check
      CHECK (status IN ('pendente','aprovado','bloqueado'));
  END IF;
END $$;

ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS logo_url TEXT;

ALTER TABLE public.couriers  ADD COLUMN IF NOT EXISTS city     TEXT;
ALTER TABLE public.couriers  ADD COLUMN IF NOT EXISTS state    TEXT;

-- A coluna `users.password` era resquicio de auth propria. As senhas vivem
-- em auth.users (hash gerenciado pelo Supabase). Manter uma coluna de senha
-- em tabela lida por todo mundo e risco desnecessario.
ALTER TABLE public.users DROP COLUMN IF EXISTS password;

-- Semear a configuracao da plataforma caso ainda nao exista.
INSERT INTO public.platform_settings (platform_name, main_city, base_delivery_fee, platform_fee_percent, courier_fee_percent)
SELECT 'Cidade Express', '', 3.99, 10, 100
WHERE NOT EXISTS (SELECT 1 FROM public.platform_settings);

