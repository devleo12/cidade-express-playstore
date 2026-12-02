-- Adicionar políticas RLS para a tabela users
-- A tabela não tinha políticas configuradas, causando erro 500 no cadastro

-- Habilitar RLS se ainda não estiver habilitado
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

-- Política de SELECT - qualquer usuário autenticado pode ver usuários
DROP POLICY IF EXISTS "users_select_policy" ON public.users;
CREATE POLICY "users_select_policy" ON public.users
FOR SELECT TO authenticated USING (true);

-- Política de INSERT - qualquer usuário pode criar (para signup)
DROP POLICY IF EXISTS "users_insert_policy" ON public.users;
CREATE POLICY "users_insert_policy" ON public.users
FOR INSERT TO authenticated WITH CHECK (true);

-- Política de UPDATE - usuários podem atualizar próprio perfil
DROP POLICY IF EXISTS "users_update_policy" ON public.users;
CREATE POLICY "users_update_policy" ON public.users
FOR UPDATE USING (auth.uid() = id);

-- Política de DELETE - apenas o próprio usuário pode excluir
DROP POLICY IF EXISTS "users_delete_policy" ON public.users;
CREATE POLICY "users_delete_policy" ON public.users
FOR DELETE USING (auth.uid() = id);

