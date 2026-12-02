-- Wallet ID de subconta Asaas. O wallet local representa contabilidade
-- interna; este ID representa a conta Asaas que recebe split real.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS asaas_wallet_id text;
COMMENT ON COLUMN public.users.asaas_wallet_id IS 'Wallet ID da subconta Asaas para split/transferencias; nunca e a carteira local.';

GRANT SELECT (asaas_wallet_id) ON public.users TO authenticated;

