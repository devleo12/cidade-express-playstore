-- Criar tabela de cidades
CREATE TABLE IF NOT EXISTS public.cities (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT NOT NULL,
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Habilitar RLS
ALTER TABLE public.cities ENABLE ROW LEVEL SECURITY;

-- Políticas para cities
CREATE POLICY "cities_select" ON public.cities
FOR SELECT TO authenticated USING (true);

CREATE POLICY "cities_insert" ON public.cities
FOR INSERT TO authenticated WITH CHECK (true);

CREATE POLICY "cities_update" ON public.cities
FOR UPDATE TO authenticated USING (true);

-- Adicionar city_id na tabela companies
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS city_id UUID REFERENCES public.cities(id);

-- Adicionar city_id na tabela users
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS city_id UUID REFERENCES public.cities(id);

-- Inserir cidades iniciais
INSERT INTO public.cities (name, state, active) VALUES
  ('São Paulo', 'SP', true),
  ('Campinas', 'SP', true),
  ('Santos', 'SP', true),
  ('São José dos Campos', 'SP', true),
  ('Sorocaba', 'SP', true),
  ('Ribeirão Preto', 'SP', true),
  ('São Bernardo do Campo', 'SP', true),
  ('Guarulhos', 'SP', true),
  ('Osasco', 'SP', true),
  ('Barueri', 'SP', true)
ON CONFLICT DO NOTHING;
