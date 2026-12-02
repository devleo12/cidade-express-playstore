-- Tabela de logs do sistema para rastrear fluxo de pedidos
CREATE TABLE IF NOT EXISTS system_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  event VARCHAR(100) NOT NULL,
  description TEXT,
  entity_type VARCHAR(50), -- order, payment, delivery, etc.
  entity_id UUID,
  user_id UUID REFERENCES auth.users(id),
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Habilitar RLS
ALTER TABLE system_logs ENABLE ROW LEVEL SECURITY;

-- Política de leitura (apenas para usuários autenticados)
CREATE POLICY "system_logs_select" ON system_logs
FOR SELECT TO authenticated USING (true);

-- Política de inserção (apenas para usuários autenticados)
CREATE POLICY "system_logs_insert" ON system_logs
FOR INSERT TO authenticated WITH CHECK (true);

-- Criar índice para buscas por tipo de entidade
CREATE INDEX idx_system_logs_entity ON system_logs(entity_type, entity_id);

-- Criar índice para buscas por data
CREATE INDEX idx_system_logs_created ON system_logs(created_at DESC);

-- Criar índice para buscas por evento
CREATE INDEX idx_system_logs_event ON system_logs(event);
