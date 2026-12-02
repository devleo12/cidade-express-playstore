-- Inicializar platform_settings com valores padrão
INSERT INTO public.platform_settings (
  platform_name, main_city, base_delivery_fee, platform_fee_percent, courier_fee_percent
)
SELECT 'Cidade Express', '', 3.99, 10, 100
WHERE NOT EXISTS (SELECT 1 FROM public.platform_settings LIMIT 1);

-- system_settings para chaves de configuração (N8N etc)
CREATE TABLE IF NOT EXISTS public.system_settings (
  key         TEXT PRIMARY KEY,
  value       TEXT,
  description TEXT,
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "system_settings_admin" ON public.system_settings;
CREATE POLICY "system_settings_admin" ON public.system_settings
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND user_type = 'admin'));

-- Realtime para notifications
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename='notifications') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'Realtime: %', SQLERRM;
END $$;

