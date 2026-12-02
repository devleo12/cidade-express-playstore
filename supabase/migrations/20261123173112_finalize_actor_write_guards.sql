CREATE OR REPLACE FUNCTION private.ce_guard_courier_insert() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN
 IF (auth.jwt()->>'role')='authenticated' AND NOT public.is_admin() AND NOT public.staff_has_permission('registrations.review') THEN
  NEW.approval_status:='pendente';NEW.status:='offline';NEW.availability_status:='offline';NEW.is_online:=false;
  NEW.approved_at:=NULL;NEW.approved_by:=NULL;NEW.active_delivery_limit:=3;NEW.total_deliveries:=0;NEW.rating:=0;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION private.ce_guard_order_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN
 IF current_user IN ('anon','authenticated') AND (
  NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.company_id IS DISTINCT FROM OLD.company_id
  OR NEW.courier_id IS DISTINCT FROM OLD.courier_id OR NEW.pickup_code IS DISTINCT FROM OLD.pickup_code
  OR NEW.delivery_code IS DISTINCT FROM OLD.delivery_code OR NEW.customer_pickup_code IS DISTINCT FROM OLD.customer_pickup_code
  OR NEW.customer_code_is_birth_date IS DISTINCT FROM OLD.customer_code_is_birth_date
  OR NEW.store_delivery IS DISTINCT FROM OLD.store_delivery OR NEW.fulfillment_type IS DISTINCT FROM OLD.fulfillment_type
  OR NEW.delivery_address IS DISTINCT FROM OLD.delivery_address OR NEW.delivery_latitude IS DISTINCT FROM OLD.delivery_latitude
  OR NEW.delivery_longitude IS DISTINCT FROM OLD.delivery_longitude OR NEW.delivery_street IS DISTINCT FROM OLD.delivery_street
  OR NEW.delivery_number IS DISTINCT FROM OLD.delivery_number OR NEW.delivery_complement IS DISTINCT FROM OLD.delivery_complement
  OR NEW.delivery_neighborhood IS DISTINCT FROM OLD.delivery_neighborhood OR NEW.delivery_postal_code IS DISTINCT FROM OLD.delivery_postal_code
  OR NEW.delivery_city IS DISTINCT FROM OLD.delivery_city OR NEW.delivery_state IS DISTINCT FROM OLD.delivery_state
 ) THEN RAISE EXCEPTION 'Identidade, atribuição e destino do pedido só podem mudar pelo servidor' USING ERRCODE='42501'; END IF;
 IF current_user='authenticated' AND NEW.status IS DISTINCT FROM OLD.status
 AND NOT public.owns_company(OLD.company_id) AND NOT public.is_admin() THEN
 RAISE EXCEPTION 'O entregador deve usar a confirmação segura do servidor' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
