-- Migration já aplicada em produção. Histórico dos pagamentos anteriores preservado.
CREATE TABLE IF NOT EXISTS public.ce_abacate_payment_intents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
 client_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 method text NOT NULL CHECK(method IN('PIX','CREDIT_CARD')),
 amount_cents integer NOT NULL CHECK(amount_cents>=100),
 status text NOT NULL DEFAULT 'CREATING' CHECK(status IN('CREATING','CREATED','INDETERMINATE','FAILED','CONFIRMED')),
 provider_payment_id text UNIQUE,
 idempotency_key text NOT NULL UNIQUE,
 failure_code text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ce_abacate_payment_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ce_abacate_payment_intents FROM anon,authenticated;
GRANT ALL ON public.ce_abacate_payment_intents TO service_role;
CREATE INDEX IF NOT EXISTS ce_abacate_intent_status_idx ON public.ce_abacate_payment_intents(status,created_at);
