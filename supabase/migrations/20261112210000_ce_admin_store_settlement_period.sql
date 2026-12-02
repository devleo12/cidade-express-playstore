-- Conciliação centralizada: valores exatos da quote imutável, não percentuais reestimados.
-- Período inclusivo no calendário local America/Sao_Paulo; limite 366 dias.
CREATE OR REPLACE FUNCTION public.ce_admin_store_settlement_period(p_from date, p_to date, p_company_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND user_type='admin') THEN
   RAISE EXCEPTION 'Acesso restrito à administração' USING ERRCODE='42501';
 END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>366 THEN
   RAISE EXCEPTION 'Informe um período válido de até 366 dias' USING ERRCODE='22023';
 END IF;
 WITH confirmed AS (
   SELECT o.id, o.company_id, o.status, q.product_cents, q.delivery_cents, q.store_net_cents,
     q.commission_cents, q.processing_surcharge_cents, q.amount_cents,
     EXISTS(SELECT 1 FROM public.wallet_transactions wt WHERE wt.external_reference='order:'||o.id::text||':company' AND wt.status='completed') AS store_credited,
     EXISTS(SELECT 1 FROM public.wallet_transactions wt WHERE wt.external_reference='order:'||o.id::text||':courier' AND wt.status='completed') AS courier_credited
   FROM public.orders o JOIN public.ce_abacate_commission_quotes q ON q.order_id=o.id
   WHERE q.quote_version='centralized-no-split-v1'
     AND EXISTS(SELECT 1 FROM public.financial_ledger l WHERE l.order_id=o.id
       AND l.entry_type='PAYMENT_RECEIVED'
       AND l.created_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
       AND l.created_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
     AND (p_company_id IS NULL OR o.company_id=p_company_id)
     AND EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=o.id AND p.gateway='abacatepay'
       AND p.provider_environment::text='production' AND p.status='confirmed'
       AND round(p.amount*100)::bigint=q.amount_cents)
     AND NOT EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=o.id AND p.status IN ('refunded','chargeback'))
 ), grouped AS (
   SELECT company_id, count(*)::int AS paid_orders,
     coalesce(sum(amount_cents),0)::bigint AS customer_charged_cents,
     coalesce(sum(product_cents),0)::bigint AS products_gross_cents,
     coalesce(sum(delivery_cents),0)::bigint AS courier_due_cents,
     coalesce(sum(commission_cents),0)::bigint AS platform_commission_cents,
     coalesce(sum(store_net_cents),0)::bigint AS store_due_cents,
     coalesce(sum(processing_surcharge_cents),0)::bigint AS checkout_processing_cents,
     coalesce(sum(CASE WHEN store_credited THEN store_net_cents ELSE 0 END),0)::bigint AS store_wallet_credited_cents,
     coalesce(sum(CASE WHEN NOT store_credited THEN store_net_cents ELSE 0 END),0)::bigint AS store_not_yet_credited_cents,
     coalesce(sum(CASE WHEN courier_credited THEN delivery_cents ELSE 0 END),0)::bigint AS courier_wallet_credited_cents,
     coalesce(sum(CASE WHEN NOT courier_credited THEN delivery_cents ELSE 0 END),0)::bigint AS courier_not_yet_credited_cents
   FROM confirmed GROUP BY company_id
 ), payout AS (
   SELECT c.id AS company_id,
     coalesce(sum(CASE WHEN w.status='completed' THEN round(w.amount*100)::bigint ELSE 0 END),0)::bigint AS wallet_withdrawn_cents,
     coalesce(sum(CASE WHEN w.status IN ('pending','approved','processing') THEN round(w.amount*100)::bigint ELSE 0 END),0)::bigint AS withdrawals_in_progress_cents
   FROM public.companies c JOIN public.withdrawals w ON w.user_id=c.owner_id AND w.user_type='company'
   WHERE (p_company_id IS NULL OR c.id=p_company_id)
     AND w.requested_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
     AND w.requested_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
   GROUP BY c.id
 ), dataset AS (
   SELECT c.id AS company_id,c.name AS company_name,c.owner_id,coalesce(round(w.balance*100)::bigint,0) AS current_wallet_available_cents,
      g.paid_orders,g.customer_charged_cents,g.products_gross_cents,g.courier_due_cents,
      g.platform_commission_cents,g.store_due_cents,g.checkout_processing_cents,
      g.store_wallet_credited_cents,g.store_not_yet_credited_cents,
      g.courier_wallet_credited_cents,g.courier_not_yet_credited_cents,
      coalesce(p.wallet_withdrawn_cents,0) AS withdrawn_in_period_cents,
      coalesce(p.withdrawals_in_progress_cents,0) AS withdrawals_in_progress_cents
    FROM grouped g JOIN public.companies c ON c.id=g.company_id
    LEFT JOIN public.wallets w ON w.user_id=c.owner_id
    LEFT JOIN payout p ON p.company_id=c.id
 )
 SELECT jsonb_build_object(
   'from',p_from,'to',p_to,'time_zone','America/Sao_Paulo',
   'companies',coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.company_name),'[]'::jsonb),
   'company_count',count(*)::int,
   'paid_orders',coalesce(sum(d.paid_orders),0)::bigint,
   'customer_charged_cents',coalesce(sum(d.customer_charged_cents),0)::bigint,
   'store_due_cents',coalesce(sum(d.store_due_cents),0)::bigint,
   'courier_due_cents',coalesce(sum(d.courier_due_cents),0)::bigint,
   'platform_commission_cents',coalesce(sum(d.platform_commission_cents),0)::bigint,
   'store_not_yet_credited_cents',coalesce(sum(d.store_not_yet_credited_cents),0)::bigint,
   'store_wallet_credited_cents',coalesce(sum(d.store_wallet_credited_cents),0)::bigint,
   'provider_fee_reconciled',false,
   'notice','Valores da venda confirmada; não representam repasses Pix executados. Saques têm suas próprias datas e podem ser de vendas de outros períodos.'
 ) INTO result FROM dataset d;
 RETURN result;
END;$$;
REVOKE ALL ON FUNCTION public.ce_admin_store_settlement_period(date,date,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_admin_store_settlement_period(date,date,uuid) TO authenticated;
CREATE INDEX IF NOT EXISTS ce_financial_ledger_payment_received_period_idx ON public.financial_ledger(created_at,order_id) WHERE entry_type='PAYMENT_RECEIVED';
