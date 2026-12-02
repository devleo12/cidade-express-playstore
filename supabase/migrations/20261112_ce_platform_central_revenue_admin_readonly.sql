-- Financial attribution, NOT a transfer and NOT a second credit to platform cash.
-- Only payments confirmed by AbacatePay in the centralized-no-split period.
CREATE OR REPLACE FUNCTION public.ce_centralized_admin_revenue_summary()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE v_user uuid:=auth.uid();v_result jsonb;
BEGIN
 IF v_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=v_user AND user_type='admin')
 THEN RAISE EXCEPTION 'Administrador necessário' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object(
   'order_count',count(*)::int,
   'charged_gross_cents',coalesce(sum(q.amount_cents),0)::bigint,
   'products_gross_cents',coalesce(sum(q.product_cents),0)::bigint,
   'delivery_gross_cents',coalesce(sum(q.delivery_cents),0)::bigint,
   'processing_surcharge_cents',coalesce(sum(q.processing_surcharge_cents),0)::bigint,
   'store_obligation_cents',coalesce(sum(q.store_net_cents),0)::bigint,
   'courier_obligation_cents',coalesce(sum(q.delivery_cents),0)::bigint,
   'platform_commission_cents',coalesce(sum(q.commission_cents),0)::bigint,
   'provider_fee_confirmed',false,
   'disbursement_note','Obrigações não são saldo disponível para saque antes da entrega; verificar estornos e transferências antes da conciliação.')
 INTO v_result
 FROM public.ce_abacate_commission_quotes q
 JOIN public.orders o ON o.id=q.order_id
 WHERE q.quote_version='centralized-no-split-v1'
 AND EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id=q.order_id
   AND p.gateway='abacatepay' AND p.provider_environment::text='production'
   AND p.status='confirmed' AND round(p.amount*100)::bigint=q.amount_cents)
 AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id=q.order_id
   AND p.status IN ('refunded','chargeback'));
 RETURN v_result;
END;$$;
REVOKE ALL ON FUNCTION public.ce_centralized_admin_revenue_summary() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ce_centralized_admin_revenue_summary() TO authenticated,service_role;
