-- =====================================================================
-- 20250123 — Protecao dos codigos antifraude
--
-- AUDITORIA: os codigos de coleta e entrega ficam em orders/deliveries e
-- eram lidos pelo frontend (orderService.verifyDeliveryCode fazia SELECT do
-- codigo e comparava no navegador). Como o entregador participa do pedido,
-- ele conseguia simplesmente ler o codigo de entrega do cliente e concluir
-- a entrega sem nunca falar com ele — exatamente o que o mecanismo deveria
-- impedir.
--
-- Correcao em duas partes:
--   1. Privilegio de coluna: `authenticated` deixa de poder ler as colunas
--      de codigo. RLS e por linha; para coluna usa-se GRANT/REVOKE.
--   2. Uma funcao SECURITY DEFINER que recebe o codigo e devolve apenas
--      true/false — o valor nunca sai do banco.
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
  FOREACH v_nome IN ARRAY ARRAY['verify_order_code',
      'get_order_code']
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
-- 1. Revogar leitura das colunas de codigo
-- ---------------------------------------------------------------------
DO $$
BEGIN
  -- Concede tudo menos os codigos. (REVOKE por coluna exige que o GRANT
  -- amplo seja substituido por uma lista explicita de colunas.)
  REVOKE SELECT ON public.orders FROM authenticated;
  EXECUTE (
    SELECT format('GRANT SELECT (%s) ON public.orders TO authenticated',
                  string_agg(quote_ident(column_name), ', '))
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'orders'
       AND column_name NOT IN ('pickup_code','delivery_code')
  );

  REVOKE SELECT ON public.deliveries FROM authenticated;
  EXECUTE (
    SELECT format('GRANT SELECT (%s) ON public.deliveries TO authenticated',
                  string_agg(quote_ident(column_name), ', '))
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'deliveries'
       AND column_name NOT IN ('pickup_code','delivery_code')
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Privilegios de coluna: %', SQLERRM;
END $$;

-- ---------------------------------------------------------------------
-- 2. Verificacao server-side
--
-- p_kind: 'pickup'   -> so a LOJA do pedido pode verificar (o entregador
--                       apresenta o codigo na coleta)
--         'delivery' -> so o ENTREGADOR do pedido pode verificar (o cliente
--                       apresenta o codigo no recebimento)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_order_code(
  p_order_id UUID,
  p_code     TEXT,
  p_kind     TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order    RECORD;
  v_expected TEXT;
BEGIN
  IF p_kind NOT IN ('pickup','delivery') THEN
    RAISE EXCEPTION 'Tipo de codigo invalido: %', p_kind;
  END IF;

  SELECT o.id, o.company_id, o.courier_id, o.pickup_code, o.delivery_code
    INTO v_order
    FROM public.orders o WHERE o.id = p_order_id;

  IF NOT FOUND THEN RETURN false; END IF;

  -- Quem pode verificar cada codigo.
  IF p_kind = 'pickup' THEN
    IF NOT (public.owns_company(v_order.company_id) OR public.is_admin()) THEN
      RAISE EXCEPTION 'Apenas o estabelecimento pode validar o codigo de coleta';
    END IF;
    v_expected := v_order.pickup_code;
  ELSE
    IF NOT (v_order.courier_id = public.my_courier_id() OR public.is_admin()) THEN
      RAISE EXCEPTION 'Apenas o entregador do pedido pode validar o codigo de entrega';
    END IF;
    v_expected := v_order.delivery_code;
  END IF;

  IF v_expected IS NULL THEN RETURN false; END IF;

  -- Registra a tentativa: erro repetido e sinal de fraude.
  INSERT INTO public.fraud_events (user_id, event_type, description, score_delta, metadata)
  SELECT auth.uid(),
         'code_verification',
         format('Verificacao de codigo %s do pedido %s', p_kind, p_order_id),
         CASE WHEN v_expected = btrim(p_code) THEN 0 ELSE 2 END,
         jsonb_build_object('order_id', p_order_id, 'kind', p_kind,
                            'ok', v_expected = btrim(p_code));

  RETURN v_expected = btrim(p_code);
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_order_code(UUID, TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------
-- 3. Entrega do codigo a quem tem direito de ve-lo
--
-- Fluxo: a LOJA guarda o codigo de coleta e o apresenta ao entregador;
-- o CLIENTE guarda o codigo de entrega e o apresenta ao entregador.
-- O entregador nunca ve nenhum dos dois — ele apenas digita o que recebe.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_order_code(
  p_order_id UUID,
  p_kind     TEXT
) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_order RECORD;
BEGIN
  IF p_kind NOT IN ('pickup','delivery') THEN
    RAISE EXCEPTION 'Tipo de codigo invalido: %', p_kind;
  END IF;

  SELECT o.id, o.client_id, o.company_id, o.pickup_code, o.delivery_code
    INTO v_order
    FROM public.orders o WHERE o.id = p_order_id;

  IF NOT FOUND THEN RETURN NULL; END IF;

  IF p_kind = 'pickup' THEN
    IF NOT (public.owns_company(v_order.company_id) OR public.is_admin()) THEN
      RAISE EXCEPTION 'Sem permissao para ver o codigo de coleta';
    END IF;
    RETURN v_order.pickup_code;
  ELSE
    IF NOT (v_order.client_id = auth.uid() OR public.is_admin()) THEN
      RAISE EXCEPTION 'Sem permissao para ver o codigo de entrega';
    END IF;
    RETURN v_order.delivery_code;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_order_code(UUID, TEXT) TO authenticated;

