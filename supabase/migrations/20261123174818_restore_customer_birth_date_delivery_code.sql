CREATE OR REPLACE FUNCTION private.ce_set_customer_order_code()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE missing text[]; birth date;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.customer_code_is_birth_date IS DISTINCT FROM OLD.customer_code_is_birth_date
       OR (OLD.customer_code_is_birth_date AND NEW.client_id IS DISTINCT FROM OLD.client_id) THEN
      RAISE EXCEPTION 'A identificação do cliente e do código é fixada na compra';
    END IF;
    IF OLD.customer_code_is_birth_date AND OLD.fulfillment_type='pickup' AND NEW.status='delivered'
       AND NEW.status IS DISTINCT FROM OLD.status AND NOT EXISTS (
         SELECT 1 FROM private.ce_customer_order_codes WHERE order_id=OLD.id AND verified_at IS NOT NULL
       ) THEN RAISE EXCEPTION 'Valide o código do cliente para concluir a retirada'; END IF;
    RETURN NEW;
  END IF;

  NEW.customer_code_is_birth_date := false;
  IF NOT coalesce((SELECT enabled FROM private.ce_checkout_code_rollout WHERE singleton), false) THEN RETURN NEW; END IF;
  missing := private.ce_checkout_missing_fields(NEW.client_id);
  IF cardinality(missing)>0 THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Complete seu cadastro antes de comprar: ' || array_to_string(missing, ', ');
  END IF;
  IF coalesce(NEW.fulfillment_type,'delivery') IN ('delivery','pickup') THEN
    SELECT birth_date INTO STRICT birth FROM private.ce_customer_birth_dates WHERE customer_id=NEW.client_id;
    NEW.customer_code_is_birth_date := true;
    NEW.pickup_code := NULL;
    NEW.delivery_code := NULL;
    NEW.customer_pickup_code := NULL;
    INSERT INTO private.ce_customer_order_codes(order_id,code) VALUES (NEW.id,to_char(birth,'DDYY'));
  END IF;
  RETURN NEW;
END;
$function$
;

-- Bring only open, unverified proofs back to the established customer rule.
WITH open_orders AS MATERIALIZED (
 SELECT o.id,o.client_id FROM public.orders o
 WHERE o.customer_code_is_birth_date AND o.status NOT IN ('delivered','cancelled','refunded')
 FOR UPDATE OF o
)
UPDATE private.ce_customer_order_codes c
 SET code=to_char(b.birth_date,'DDYY')
 FROM open_orders o JOIN private.ce_customer_birth_dates b ON b.customer_id=o.client_id
 WHERE c.order_id=o.id AND c.verified_at IS NULL;

UPDATE private.ce_checkout_code_rollout SET enabled=true WHERE singleton;
