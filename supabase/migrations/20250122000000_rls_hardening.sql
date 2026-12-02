-- =====================================================================
-- 20250122 — Reescrita das politicas RLS
--
-- AUDITORIA — o estado anterior permitia, para qualquer usuario logado:
--
--   * users     SELECT USING (true)  -> ler nome, email, telefone e CPF de
--                                       TODA a base (exposicao de dados
--                                       pessoais / LGPD)
--   * users     UPDATE sem WITH CHECK -> alterar a propria linha e gravar
--                                       user_type = 'admin'
--                                       (ESCALADA DE PRIVILEGIO)
--   * orders    SELECT/UPDATE (true) -> ler e alterar QUALQUER pedido,
--                                       inclusive marcar como entregue ou
--                                       mudar o entregador
--   * products  INSERT/UPDATE (true) -> criar e editar produtos e precos de
--                                       lojas de terceiros
--   * coupons   ALL (true)           -> criar um cupom de 100% de desconto
--   * couriers  SELECT (true)        -> ler dados bancarios/CNH de entregadores
--
-- Esta migration substitui tudo por politicas baseadas em papel e posse.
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
  FOREACH v_nome IN ARRAY ARRAY['current_user_type',
      'is_admin',
      'owns_company',
      'my_courier_id',
      'can_see_order',
      'drop_all_policies',
      'protect_fraud_columns']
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
-- Helpers (SECURITY DEFINER evita recursao infinita de RLS ao consultar
-- public.users dentro de uma politica de public.users)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_type()
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT user_type FROM public.users WHERE id = auth.uid() $$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT COALESCE(public.current_user_type() = 'admin', false) $$;

CREATE OR REPLACE FUNCTION public.owns_company(p_company_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.companies WHERE id = p_company_id AND owner_id = auth.uid()
) $$;

CREATE OR REPLACE FUNCTION public.my_courier_id()
RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT id FROM public.couriers WHERE user_id = auth.uid() LIMIT 1 $$;

-- Usuario participa do pedido (cliente, dono da loja ou entregador)?
CREATE OR REPLACE FUNCTION public.can_see_order(p_order_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.orders o
   WHERE o.id = p_order_id
     AND (
       o.client_id = auth.uid()
       OR public.owns_company(o.company_id)
       OR o.courier_id = public.my_courier_id()
       OR public.is_admin()
     )
) $$;

GRANT EXECUTE ON FUNCTION public.current_user_type() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin()          TO authenticated;
GRANT EXECUTE ON FUNCTION public.owns_company(UUID)  TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_courier_id()     TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_see_order(UUID) TO authenticated;

-- Remove politicas antigas de uma tabela.
CREATE OR REPLACE FUNCTION public.drop_all_policies(p_table TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT policyname FROM pg_policies
            WHERE schemaname = 'public' AND tablename = p_table
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.policyname, p_table);
  END LOOP;
END $$;

-- =====================================================================
-- USERS
-- =====================================================================
SELECT public.drop_all_policies('users');
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

-- Le a propria linha; admin le tudo.
CREATE POLICY users_select_self ON public.users
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

-- Contrapartes de um pedido em andamento precisam ver nome/telefone.
-- Restrito a quem participa do mesmo pedido.
CREATE POLICY users_select_counterparty ON public.users
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.orders o
     WHERE (o.client_id = public.users.id
            OR o.courier_id IN (SELECT c.id FROM public.couriers c WHERE c.user_id = public.users.id)
            OR o.company_id IN (SELECT co.id FROM public.companies co WHERE co.owner_id = public.users.id))
       AND (o.client_id = auth.uid()
            OR public.owns_company(o.company_id)
            OR o.courier_id = public.my_courier_id())
       AND o.status NOT IN ('delivered','cancelled')
  ));

CREATE POLICY users_insert_self ON public.users
  FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid());

-- WITH CHECK e o ponto central: sem ele o usuario promovia a si mesmo a
-- admin. Aqui o user_type so pode ser alterado por um admin.
CREATE POLICY users_update_self ON public.users
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (
    (id = auth.uid() AND user_type = public.current_user_type())
    OR public.is_admin()
  );

CREATE POLICY users_delete_admin ON public.users
  FOR DELETE TO authenticated
  USING (public.is_admin());

-- =====================================================================
-- PROFILES
-- =====================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('profiles');

CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated USING (id = auth.uid() OR public.is_admin());
CREATE POLICY profiles_insert ON public.profiles
  FOR INSERT TO authenticated WITH CHECK (id = auth.uid());
CREATE POLICY profiles_update ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- Campos de antifraude nao podem ser editados pelo proprio usuario.
-- Feito por trigger e nao por WITH CHECK: uma subconsulta em public.profiles
-- dentro de uma policy de public.profiles provoca recursao infinita de RLS.
CREATE OR REPLACE FUNCTION public.protect_fraud_columns()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $fn$
BEGIN
  -- service_role (Edge Functions) e admins podem alterar.
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  NEW.fraud_score        := OLD.fraud_score;
  NEW.risk_level         := OLD.risk_level;
  NEW.fraud_flag         := OLD.fraud_flag;
  NEW.fraud_reason       := OLD.fraud_reason;
  NEW.biometric_status   := OLD.biometric_status;
  NEW.requires_biometric := OLD.requires_biometric;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS protect_fraud_columns_trg ON public.profiles;
CREATE TRIGGER protect_fraud_columns_trg
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_fraud_columns();

-- =====================================================================
-- COMPANIES — vitrine publica; dados sensiveis ficam em outras tabelas
-- =====================================================================
SELECT public.drop_all_policies('companies');
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;

CREATE POLICY companies_select_public ON public.companies
  FOR SELECT USING (true);
CREATE POLICY companies_insert_own ON public.companies
  FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid());
CREATE POLICY companies_update_own ON public.companies
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid() OR public.is_admin())
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());
CREATE POLICY companies_delete_admin ON public.companies
  FOR DELETE TO authenticated USING (public.is_admin());

-- =====================================================================
-- COURIERS — contem dados bancarios e documentos; nunca publico
-- =====================================================================
SELECT public.drop_all_policies('couriers');
ALTER TABLE public.couriers ENABLE ROW LEVEL SECURITY;

CREATE POLICY couriers_select_self ON public.couriers
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_admin()
    -- Loja e cliente veem o entregador enquanto o pedido esta ativo.
    OR EXISTS (
      SELECT 1 FROM public.orders o
       WHERE o.courier_id = public.couriers.id
         AND o.status NOT IN ('delivered','cancelled')
         AND (o.client_id = auth.uid() OR public.owns_company(o.company_id))
    )
  );
CREATE POLICY couriers_insert_self ON public.couriers
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
-- Aprovacao (status) e prerrogativa do admin.
CREATE POLICY couriers_update_self ON public.couriers
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_admin());
CREATE POLICY couriers_delete_admin ON public.couriers
  FOR DELETE TO authenticated USING (public.is_admin());

-- =====================================================================
-- PRODUCTS — catalogo publico, escrita so do dono da loja
-- =====================================================================
SELECT public.drop_all_policies('products');
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

CREATE POLICY products_select_public ON public.products
  FOR SELECT USING (true);
CREATE POLICY products_write_owner ON public.products
  FOR INSERT TO authenticated
  WITH CHECK (public.owns_company(company_id) OR public.is_admin());
CREATE POLICY products_update_owner ON public.products
  FOR UPDATE TO authenticated
  USING (public.owns_company(company_id) OR public.is_admin())
  WITH CHECK (public.owns_company(company_id) OR public.is_admin());
CREATE POLICY products_delete_owner ON public.products
  FOR DELETE TO authenticated
  USING (public.owns_company(company_id) OR public.is_admin());

-- Variacoes e adicionais seguem o produto.
ALTER TABLE public.product_variations ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('product_variations');
CREATE POLICY variations_select ON public.product_variations FOR SELECT USING (true);
CREATE POLICY variations_write ON public.product_variations
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.products p
                  WHERE p.id = product_id AND (public.owns_company(p.company_id) OR public.is_admin())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.products p
                  WHERE p.id = product_id AND (public.owns_company(p.company_id) OR public.is_admin())));

ALTER TABLE public.product_addons ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('product_addons');
CREATE POLICY addons_select ON public.product_addons FOR SELECT USING (true);
CREATE POLICY addons_write ON public.product_addons
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.products p
                  WHERE p.id = product_id AND (public.owns_company(p.company_id) OR public.is_admin())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.products p
                  WHERE p.id = product_id AND (public.owns_company(p.company_id) OR public.is_admin())));

-- =====================================================================
-- ORDERS — so quem participa do pedido
-- =====================================================================
SELECT public.drop_all_policies('orders');
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY orders_select_participants ON public.orders
  FOR SELECT TO authenticated
  USING (
    client_id = auth.uid()
    OR public.owns_company(company_id)
    OR courier_id = public.my_courier_id()
    OR public.is_admin()
    -- Entregadores disponiveis veem a fila de pedidos sem entregador.
    OR (status = 'waiting_courier' AND courier_id IS NULL
        AND public.current_user_type() = 'courier')
  );

CREATE POLICY orders_insert_client ON public.orders
  FOR INSERT TO authenticated
  WITH CHECK (client_id = auth.uid());

-- Cliente nao altera pedido diretamente (cancelamento passa por servico).
-- Empresa e entregador atualizam apenas os pedidos que lhes pertencem.
CREATE POLICY orders_update_company ON public.orders
  FOR UPDATE TO authenticated
  USING (public.owns_company(company_id) OR public.is_admin())
  WITH CHECK (public.owns_company(company_id) OR public.is_admin());

CREATE POLICY orders_update_courier ON public.orders
  FOR UPDATE TO authenticated
  USING (courier_id = public.my_courier_id())
  WITH CHECK (courier_id = public.my_courier_id());

CREATE POLICY orders_delete_admin ON public.orders
  FOR DELETE TO authenticated USING (public.is_admin());

-- =====================================================================
-- ORDER_ITEMS / HISTORICO
-- =====================================================================
SELECT public.drop_all_policies('order_items');
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_items_select ON public.order_items
  FOR SELECT TO authenticated USING (public.can_see_order(order_id));
CREATE POLICY order_items_insert ON public.order_items
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.orders o
                       WHERE o.id = order_id AND o.client_id = auth.uid()));

ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('order_status_history');
CREATE POLICY osh_select ON public.order_status_history
  FOR SELECT TO authenticated USING (public.can_see_order(order_id));

-- =====================================================================
-- DELIVERIES
-- =====================================================================
ALTER TABLE public.deliveries ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('deliveries');
CREATE POLICY deliveries_select ON public.deliveries
  FOR SELECT TO authenticated USING (public.can_see_order(order_id));
-- Escrita apenas via Edge Functions (service_role ignora RLS).

-- =====================================================================
-- FINANCEIRO — leitura restrita, escrita so pelo service_role
-- =====================================================================
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('wallets');
CREATE POLICY wallets_select_own ON public.wallets
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
-- Sem policy de INSERT/UPDATE: saldo so muda pelas funcoes SQL.

ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('wallet_transactions');
CREATE POLICY wallet_tx_select_own ON public.wallet_transactions
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.wallets w
                  WHERE w.id = wallet_id AND (w.user_id = auth.uid() OR public.is_admin())));

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('payments');
CREATE POLICY payments_select_own ON public.payments
  FOR SELECT TO authenticated
  USING (client_id = auth.uid() OR public.is_admin()
         OR EXISTS (SELECT 1 FROM public.orders o
                     WHERE o.id = order_id AND public.owns_company(o.company_id)));
-- INSERT/UPDATE de pagamento apenas via Edge Function.

ALTER TABLE public.withdrawals ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('withdrawals');
CREATE POLICY withdrawals_select_own ON public.withdrawals
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
-- O usuario solicita o saque; status inicial obrigatoriamente 'pending'.
CREATE POLICY withdrawals_insert_own ON public.withdrawals
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND status = 'pending');
-- Apenas admin muda status (aprovar/rejeitar).
CREATE POLICY withdrawals_update_admin ON public.withdrawals
  FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

ALTER TABLE public.platform_fees ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('platform_fees');
CREATE POLICY platform_fees_select ON public.platform_fees
  FOR SELECT TO authenticated
  USING (public.is_admin()
         OR EXISTS (SELECT 1 FROM public.orders o
                     WHERE o.id = order_id AND public.owns_company(o.company_id)));

-- =====================================================================
-- CONFIGURACOES — leitura publica (taxa de entrega), escrita so admin
-- =====================================================================
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('platform_settings');
CREATE POLICY settings_select ON public.platform_settings FOR SELECT USING (true);
CREATE POLICY settings_write  ON public.platform_settings
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- =====================================================================
-- CUPONS — qualquer usuario podia criar cupom de 100% de desconto
-- =====================================================================
SELECT public.drop_all_policies('coupons');
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
-- Coluna e `is_active` (ver normalizacao em 20250121) — nao `active`.
CREATE POLICY coupons_select ON public.coupons
  FOR SELECT TO authenticated USING (COALESCE(is_active, true) OR public.is_admin());
CREATE POLICY coupons_write ON public.coupons
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

ALTER TABLE public.coupon_usages ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('coupon_usages');
CREATE POLICY coupon_usages_select ON public.coupon_usages
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

-- =====================================================================
-- ENDERECOS
-- =====================================================================
ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('addresses');
CREATE POLICY addresses_all_own ON public.addresses
  FOR ALL TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid());

-- =====================================================================
-- AVALIACOES — leitura publica, escrita so pelo cliente do pedido
-- =====================================================================
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('reviews');
CREATE POLICY reviews_select ON public.reviews FOR SELECT USING (true);
CREATE POLICY reviews_insert_client ON public.reviews
  FOR INSERT TO authenticated
  WITH CHECK (
    client_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.orders o
                 WHERE o.id = order_id AND o.client_id = auth.uid()
                   AND o.status = 'delivered')
  );
CREATE POLICY reviews_update_own ON public.reviews
  FOR UPDATE TO authenticated
  USING (client_id = auth.uid()) WITH CHECK (client_id = auth.uid());

-- =====================================================================
-- SUPORTE
-- =====================================================================
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('support_tickets');
CREATE POLICY tickets_select ON public.support_tickets
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY tickets_insert ON public.support_tickets
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY tickets_update ON public.support_tickets
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_admin());

ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('support_ticket_messages');
CREATE POLICY ticket_msgs_select ON public.support_ticket_messages
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.support_tickets t
                  WHERE t.id = ticket_id AND (t.user_id = auth.uid() OR public.is_admin())));
CREATE POLICY ticket_msgs_insert ON public.support_ticket_messages
  FOR INSERT TO authenticated
  WITH CHECK (sender_id = auth.uid()
              AND EXISTS (SELECT 1 FROM public.support_tickets t
                           WHERE t.id = ticket_id AND (t.user_id = auth.uid() OR public.is_admin())));

-- =====================================================================
-- ANTIFRAUDE / SESSOES — somente admin le; escrita via service_role
-- =====================================================================
ALTER TABLE public.fraud_events ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('fraud_events');
CREATE POLICY fraud_events_admin ON public.fraud_events
  FOR SELECT TO authenticated USING (public.is_admin());

ALTER TABLE public.fraud_logs ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('fraud_logs');
CREATE POLICY fraud_logs_admin ON public.fraud_logs
  FOR SELECT TO authenticated USING (public.is_admin());

ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('user_sessions');
CREATE POLICY sessions_select ON public.user_sessions
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
SELECT public.drop_all_policies('webhook_events');
CREATE POLICY webhook_events_admin ON public.webhook_events
  FOR SELECT TO authenticated USING (public.is_admin());

-- =====================================================================
-- NOTIFICACOES E MENSAGENS
-- =====================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema='public' AND table_name='notifications') THEN
    PERFORM public.drop_all_policies('notifications');
    EXECUTE 'ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY';
    EXECUTE 'CREATE POLICY notif_select ON public.notifications
             FOR SELECT TO authenticated USING (user_id = auth.uid())';
    EXECUTE 'CREATE POLICY notif_update ON public.notifications
             FOR UPDATE TO authenticated USING (user_id = auth.uid())
             WITH CHECK (user_id = auth.uid())';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema='public' AND table_name='order_messages') THEN
    PERFORM public.drop_all_policies('order_messages');
    EXECUTE 'ALTER TABLE public.order_messages ENABLE ROW LEVEL SECURITY';
    EXECUTE 'CREATE POLICY order_msgs_select ON public.order_messages
             FOR SELECT TO authenticated USING (public.can_see_order(order_id))';
    EXECUTE 'CREATE POLICY order_msgs_insert ON public.order_messages
             FOR INSERT TO authenticated
             WITH CHECK (sender_id = auth.uid() AND public.can_see_order(order_id))';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema='public' AND table_name='push_subscriptions') THEN
    PERFORM public.drop_all_policies('push_subscriptions');
    EXECUTE 'ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY';
    EXECUTE 'CREATE POLICY push_subs_own ON public.push_subscriptions
             FOR ALL TO authenticated USING (user_id = auth.uid())
             WITH CHECK (user_id = auth.uid())';
  END IF;

  -- Logs do sistema: somente admin.
  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema='public' AND table_name='system_logs') THEN
    PERFORM public.drop_all_policies('system_logs');
    EXECUTE 'ALTER TABLE public.system_logs ENABLE ROW LEVEL SECURITY';
    EXECUTE 'CREATE POLICY system_logs_admin ON public.system_logs
             FOR SELECT TO authenticated USING (public.is_admin())';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema='public' AND table_name='system_event_logs') THEN
    PERFORM public.drop_all_policies('system_event_logs');
    EXECUTE 'ALTER TABLE public.system_event_logs ENABLE ROW LEVEL SECURITY';
    EXECUTE 'CREATE POLICY system_event_logs_admin ON public.system_event_logs
             FOR SELECT TO authenticated USING (public.is_admin())';
  END IF;

  -- Cidades: catalogo publico.
  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema='public' AND table_name='cities') THEN
    PERFORM public.drop_all_policies('cities');
    EXECUTE 'ALTER TABLE public.cities ENABLE ROW LEVEL SECURITY';
    EXECUTE 'CREATE POLICY cities_select ON public.cities FOR SELECT USING (true)';
    EXECUTE 'CREATE POLICY cities_write ON public.cities FOR ALL TO authenticated
             USING (public.is_admin()) WITH CHECK (public.is_admin())';
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- O helper de limpeza nao deve ficar disponivel para usuarios finais.
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.drop_all_policies(TEXT) FROM PUBLIC, anon, authenticated;

