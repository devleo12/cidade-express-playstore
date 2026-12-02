-- Tabela de logs de eventos do sistema
CREATE TABLE IF NOT EXISTS system_event_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  event_type VARCHAR(100) NOT NULL,
  event_category VARCHAR(50) NOT NULL,
  description TEXT,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  entity_type VARCHAR(50),
  entity_id VARCHAR(255),
  metadata JSONB DEFAULT '{}',
  ip_address VARCHAR(45),
  user_agent TEXT,
  severity VARCHAR(20) DEFAULT 'info',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Índices para performance
CREATE INDEX IF NOT EXISTS idx_event_logs_user_id ON system_event_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_event_logs_entity ON system_event_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_event_logs_type ON system_event_logs(event_type);
CREATE INDEX IF NOT EXISTS idx_event_logs_created ON system_event_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_logs_severity ON system_event_logs(severity);

-- Habilitar RLS
ALTER TABLE system_event_logs ENABLE ROW LEVEL SECURITY;

-- Políticas de acesso
CREATE POLICY "system_event_logs_select" ON system_event_logs
FOR SELECT TO authenticated USING (true);

CREATE POLICY "system_event_logs_insert" ON system_event_logs
FOR INSERT TO authenticated WITH CHECK (true);

-- Criar função para limpar logs antigos (mais de 90 dias)
CREATE OR REPLACE FUNCTION cleanup_old_logs()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  DELETE FROM system_event_logs 
  WHERE created_at < NOW() - INTERVAL '90 days';
END;
$$;
