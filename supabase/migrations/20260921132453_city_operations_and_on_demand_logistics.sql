-- Operacao municipal e Cidade Express Envios.
-- A tabela platform_settings permanece como fallback global durante a migracao.

ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS included_delivery_km NUMERIC(8,2) NOT NULL DEFAULT 2;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS extra_km_fee NUMERIC(10,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.city_operation_settings (
  city_id UUID PRIMARY KEY REFERENCES public.cities(id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  base_delivery_fee NUMERIC(10,2) CHECK (base_delivery_fee IS NULL OR base_delivery_fee >= 0),
  included_delivery_km NUMERIC(8,2) CHECK (included_delivery_km IS NULL OR included_delivery_km >= 0),
  extra_km_fee NUMERIC(10,2) CHECK (extra_km_fee IS NULL OR extra_km_fee >= 0),
  max_radius_km NUMERIC(8,2) CHECK (max_radius_km IS NULL OR max_radius_km > 0),
  platform_fee_percent NUMERIC(5,2) CHECK (platform_fee_percent IS NULL OR platform_fee_percent BETWEEN 0 AND 100),
  operating_hours JSONB NOT NULL DEFAULT '{}'::jsonb,
  coverage_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.city_operation_settings (
  city_id, base_delivery_fee, included_delivery_km, extra_km_fee, platform_fee_percent
)
SELECT c.id, p.base_delivery_fee, p.included_delivery_km, p.extra_km_fee, p.platform_fee_percent
FROM public.cities c
CROSS JOIN LATERAL (SELECT * FROM public.platform_settings ORDER BY created_at LIMIT 1) p
ON CONFLICT (city_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.delivery_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id),
  city_id UUID NOT NULL REFERENCES public.cities(id),
  courier_id UUID REFERENCES public.couriers(id),
  external_reference TEXT,
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT NOT NULL,
  pickup_address TEXT NOT NULL,
  pickup_latitude NUMERIC(10,7),
  pickup_longitude NUMERIC(10,7),
  delivery_address TEXT NOT NULL,
  delivery_latitude NUMERIC(10,7),
  delivery_longitude NUMERIC(10,7),
  route_distance_km NUMERIC(8,2) NOT NULL CHECK (route_distance_km >= 0),
  route_duration_minutes INTEGER CHECK (route_duration_minutes IS NULL OR route_duration_minutes >= 0),
  route_source TEXT NOT NULL DEFAULT 'estimate' CHECK (route_source IN ('routing','estimate')),
  quoted_fee NUMERIC(10,2) NOT NULL CHECK (quoted_fee >= 0),
  charged_fee NUMERIC(10,2) NOT NULL CHECK (charged_fee >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft','awaiting_payment','waiting_courier','assigned','picked_up','in_transit','delivered','cancelled'
  )),
  pickup_code_hash TEXT,
  delivery_code_hash TEXT,
  notes TEXT,
  accepted_at TIMESTAMPTZ,
  picked_up_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT delivery_requests_quote_charge_match CHECK (quoted_fee = charged_fee)
);

CREATE UNIQUE INDEX IF NOT EXISTS delivery_requests_company_reference_uq
  ON public.delivery_requests(company_id, external_reference) WHERE external_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_requests_city_status_idx ON public.delivery_requests(city_id, status, created_at);
CREATE INDEX IF NOT EXISTS delivery_requests_courier_status_idx ON public.delivery_requests(courier_id, status);

CREATE TABLE IF NOT EXISTS public.dispatch_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES public.orders(id) ON DELETE CASCADE,
  delivery_request_id UUID REFERENCES public.delivery_requests(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL CHECK (attempt_number >= 0),
  radius_km NUMERIC(8,2) NOT NULL CHECK (radius_km > 0),
  candidate_ids UUID[] NOT NULL DEFAULT '{}',
  notified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  CHECK ((order_id IS NOT NULL)::int + (delivery_request_id IS NOT NULL)::int = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS dispatch_attempt_order_uq ON public.dispatch_attempts(order_id, attempt_number) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS dispatch_attempt_request_uq ON public.dispatch_attempts(delivery_request_id, attempt_number) WHERE delivery_request_id IS NOT NULL;

ALTER TABLE public.city_operation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispatch_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS city_operation_read ON public.city_operation_settings;
CREATE POLICY city_operation_read ON public.city_operation_settings FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS city_operation_admin_write ON public.city_operation_settings;
CREATE POLICY city_operation_admin_write ON public.city_operation_settings FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.user_type = 'admin'))
WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.user_type = 'admin'));

DROP POLICY IF EXISTS delivery_requests_select ON public.delivery_requests;
CREATE POLICY delivery_requests_select ON public.delivery_requests FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.companies c WHERE c.id = company_id AND c.owner_id = (SELECT auth.uid()))
  OR EXISTS (SELECT 1 FROM public.couriers c WHERE c.id = courier_id AND c.user_id = (SELECT auth.uid()))
  OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.user_type = 'admin')
);
REVOKE ALL ON public.city_operation_settings, public.delivery_requests, public.dispatch_attempts FROM anon, authenticated;
GRANT SELECT ON public.city_operation_settings TO authenticated;
GRANT SELECT ON public.delivery_requests TO authenticated;

CREATE OR REPLACE FUNCTION public.accept_delivery_request(p_request_id UUID)
RETURNS public.delivery_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_courier public.couriers; v_request public.delivery_requests;
BEGIN
  SELECT * INTO v_courier FROM public.couriers
   WHERE user_id = (SELECT auth.uid()) AND approval_status = 'aprovado' AND availability_status = 'online'
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Entregador indisponivel ou nao aprovado'; END IF;

  UPDATE public.delivery_requests SET courier_id = v_courier.id, status = 'assigned', accepted_at = now(), updated_at = now()
   WHERE id = p_request_id AND status = 'waiting_courier' AND courier_id IS NULL
   RETURNING * INTO v_request;
  IF NOT FOUND THEN RAISE EXCEPTION 'Solicitacao indisponivel ou ja aceita'; END IF;

  UPDATE public.couriers SET availability_status = 'busy' WHERE id = v_courier.id;
  RETURN v_request;
END $$;
REVOKE ALL ON FUNCTION public.accept_delivery_request(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_delivery_request(UUID) TO authenticated;

COMMENT ON TABLE public.delivery_requests IS
  'Entregas sob demanda independentes de orders; evita pedido ficticio e separa financeiro de marketplace.';

