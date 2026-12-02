-- Quotes created by the payment service BEFORE sending a PIX to the provider.
-- These are not provider-balance confirmations; they describe the expected split.
CREATE TABLE IF NOT EXISTS public.ce_abacate_commission_quotes (
 order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
 payment_intent_id uuid NOT NULL REFERENCES public.ce_abacate_payment_intents(id),
 product_cents bigint NOT NULL CHECK(product_cents>0),
 delivery_cents bigint NOT NULL CHECK(delivery_cents>=0),
 processing_surcharge_cents bigint NOT NULL CHECK(processing_surcharge_cents>=0),
 commission_cents bigint NOT NULL CHECK(commission_cents>=0),
 store_net_cents bigint NOT NULL CHECK(store_net_cents>=0),
 amount_cents bigint NOT NULL CHECK(amount_cents>0),
 quote_version text NOT NULL DEFAULT 'products-only-v2',
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT ce_quote_product_balance CHECK(product_cents=commission_cents+store_net_cents),
 CONSTRAINT ce_quote_total_balance CHECK(amount_cents=product_cents+delivery_cents+processing_surcharge_cents)
);
ALTER TABLE public.ce_abacate_commission_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ce_abacate_commission_quotes FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON TABLE public.ce_abacate_commission_quotes TO service_role;
CREATE OR REPLACE FUNCTION private.ce_book_abacate_commission_on_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
DECLARE q public.ce_abacate_commission_quotes%rowtype;
BEGIN
 IF NEW.gateway IS DISTINCT FROM 'abacatepay' OR NEW.status IS DISTINCT FROM 'confirmed'
 OR NEW.provider_environment::text IS DISTINCT FROM 'production' THEN RETURN NEW; END IF;
 SELECT * INTO q FROM public.ce_abacate_commission_quotes WHERE order_id=NEW.order_id;
 IF NOT FOUND OR q.commission_cents=0 OR round(NEW.amount*100)::bigint IS DISTINCT FROM q.amount_cents
 THEN RETURN NEW; END IF;
 INSERT INTO public.financial_ledger(order_id,payment_id,entry_type,account_type,direction,amount,environment,correlation_id,external_reference,metadata)
 VALUES(NEW.order_id,NEW.id,'PLATFORM_COMMISSION_ACCRUED','platform','CREDIT',q.commission_cents::numeric/100,'production',
        coalesce(NEW.correlation_id,gen_random_uuid()),'commission-v2:'||NEW.order_id::text,
        jsonb_build_object('quote_version',q.quote_version,'store_net_cents',q.store_net_cents,
         'provider_settled',false,'description','Commission accrual; provider balance must be reconciled'))
 ON CONFLICT(entry_type,external_reference,direction,account_type) DO NOTHING;
 RETURN NEW;
END;$$;
DROP TRIGGER IF EXISTS ce_abacate_commission_record_on_payment ON public.payments;
CREATE TRIGGER ce_abacate_commission_record_on_payment AFTER INSERT OR UPDATE OF status ON public.payments
FOR EACH ROW EXECUTE FUNCTION private.ce_book_abacate_commission_on_payment();
REVOKE ALL ON FUNCTION private.ce_book_abacate_commission_on_payment() FROM PUBLIC,anon,authenticated;
