-- Tabela de transações para split financeiro
CREATE TABLE IF NOT EXISTS transactions (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
  company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
  courier_id UUID REFERENCES couriers(id) ON DELETE SET NULL,
  company_amount NUMERIC(10,2) NOT NULL,
  courier_amount NUMERIC(10,2) NOT NULL,
  platform_fee NUMERIC(10,2) NOT NULL,
  total_amount NUMERIC(10,2) NOT NULL,
  status VARCHAR(50) DEFAULT 'pending' NOT NULL,
  payment_method VARCHAR(20),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Habilitar RLS
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;

-- Políticas RLS para transactions
CREATE POLICY "transactions_select_policy" ON transactions
FOR SELECT TO authenticated USING (true);

CREATE POLICY "transactions_insert_policy" ON transactions
FOR INSERT TO authenticated WITH CHECK (true);

CREATE POLICY "transactions_update_policy" ON transactions
FOR UPDATE TO authenticated USING (true);

-- Tabela de configurações da plataforma
CREATE TABLE IF NOT EXISTS platform_config (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  key VARCHAR(100) NOT NULL UNIQUE,
  value TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Inserir configuração padrão de taxa da plataforma
INSERT INTO platform_config (key, value, description) 
VALUES ('platform_fee_percent', '10', 'Porcentagem da plataforma sobre cada pedido')
ON CONFLICT (key) DO NOTHING;

-- Habilitar RLS
ALTER TABLE platform_config ENABLE ROW LEVEL SECURITY;

-- Políticas RLS para platform_config
CREATE POLICY "platform_config_select_policy" ON platform_config
FOR SELECT TO authenticated USING (true);

CREATE POLICY "platform_config_update_policy" ON platform_config
FOR UPDATE TO authenticated USING (true);
