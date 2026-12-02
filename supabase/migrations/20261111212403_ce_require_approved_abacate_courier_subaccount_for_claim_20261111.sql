-- Reaplica a mesma validação da produção aos três fluxos de aceite.
-- Mantém todo o corpo das funções preexistentes, evitando sobrescrever regras de disponibilidade.
DO $migration$
DECLARE f text; ddl text;
DECLARE existing_guard text := 'IF NOT EXISTS (SELECT 1 FROM public.wallets w WHERE w.user_id=v_courier.user_id) THEN';
DECLARE provider_guard text := $guard$
IF NOT EXISTS (
 SELECT 1 FROM public.financial_accounts fa
 WHERE fa.owner_type='courier' AND fa.courier_id=v_courier.id
 AND fa.provider='abacatepay' AND fa.environment::text='production'
 AND fa.account_status::text='APPROVED'
 AND fa.provider_account_id IS NOT NULL
) THEN
 RAISE EXCEPTION 'Crie e aprove sua subconta AbacatePay antes de aceitar entregas.' USING errcode='P0001';
END IF;
$guard$;
BEGIN
 FOREACH f IN ARRAY ARRAY['claim_delivery','ce_accept_delivery_request','accept_delivery_request'] LOOP
  SELECT pg_get_functiondef(to_regprocedure('public.'||f||'(uuid)')) INTO ddl;
  IF ddl IS NULL OR position(existing_guard in ddl)=0 THEN
    RAISE EXCEPTION 'Fluxo % sem trava de carteira anterior; revisar manualmente',f;
  END IF;
  IF position('Crie e aprove sua subconta AbacatePay' in ddl)=0 THEN
   EXECUTE replace(ddl,existing_guard,provider_guard || E'\n' || existing_guard) || ';';
  END IF;
 END LOOP;
END;
$migration$;
