-- Adicionar campos faltantes na tabela companies
ALTER TABLE public.companies 
ADD COLUMN IF NOT EXISTS cnpj TEXT,
ADD COLUMN IF NOT EXISTS phone TEXT,
ADD COLUMN IF NOT EXISTS email TEXT,
ADD COLUMN IF NOT EXISTS state TEXT,
ADD COLUMN IF NOT EXISTS cep TEXT,
ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pendente',
ADD COLUMN IF NOT EXISTS logo_url TEXT,
ADD COLUMN IF NOT EXISTS banner_url TEXT,
ADD COLUMN IF NOT EXISTS min_order FLOAT DEFAULT 0,
ADD COLUMN IF NOT EXISTS opening_time TEXT,
ADD COLUMN IF NOT EXISTS closing_time TEXT,
ADD COLUMN IF NOT EXISTS days_open INTEGER[] DEFAULT '{0,1,2,3,4,5,6}';

-- Criar índice para status
CREATE INDEX IF NOT EXISTS idx_companies_status ON public.companies(status);

