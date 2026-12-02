-- Tabela de device tokens para push notifications
CREATE TABLE IF NOT EXISTS device_tokens (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL DEFAULT 'web',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  last_used_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Tabela de subscriptions de push
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  keys JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Habilitar RLS
ALTER TABLE device_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;

-- Políticas para device_tokens
CREATE POLICY "device_tokens_select" ON device_tokens
FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE POLICY "device_tokens_insert" ON device_tokens
FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

CREATE POLICY "device_tokens_delete" ON device_tokens
FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- Políticas para push_subscriptions
CREATE POLICY "push_subs_select" ON push_subscriptions
FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE POLICY "push_subs_insert" ON push_subscriptions
FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

CREATE POLICY "push_subs_delete" ON push_subscriptions
FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- Índices
CREATE INDEX device_tokens_user_idx ON device_tokens(user_id);
CREATE INDEX push_subs_user_idx ON push_subscriptions(user_id);
CREATE INDEX push_subs_endpoint_idx ON push_subscriptions(endpoint);
