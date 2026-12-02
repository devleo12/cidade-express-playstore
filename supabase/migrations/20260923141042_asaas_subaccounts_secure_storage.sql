CREATE TABLE IF NOT EXISTS public.asaas_subaccounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider_account_id text,
  wallet_id text NOT NULL,
  api_key text NOT NULL,
  environment text NOT NULL CHECK (environment IN ('sandbox','production')),
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, environment),
  UNIQUE (wallet_id, environment)
);

ALTER TABLE public.asaas_subaccounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asaas_subaccounts FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.asaas_subaccounts TO service_role;

