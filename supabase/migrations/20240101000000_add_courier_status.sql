-- Adicionar campo status na tabela couriers
ALTER TABLE couriers ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'offline';

-- Atualizar registros existentes para 'offline'
UPDATE couriers SET status = 'offline' WHERE status IS NULL;

-- Criar índice para consultas por status
CREATE INDEX IF NOT EXISTS idx_couriers_status ON couriers(status);
CREATE INDEX IF NOT EXISTS idx_couriers_is_online_status ON couriers(is_online, status);
