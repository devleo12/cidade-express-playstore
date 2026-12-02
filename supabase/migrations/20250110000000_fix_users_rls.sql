-- Corrigir políticas RLS para permitir signup corretamente
-- O trigger handle_new_user usa SECURITY DEFINER, mas as políticas
-- estavam impedindo inserções manuais necessárias para company/courier

-- Remover políticas antigas
DROP POLICY IF EXISTS "Users can read all users" ON public.users;
DROP POLICY IF EXISTS "Users can insert their own data" ON public.users;
DROP POLICY IF EXISTS "Users can update own data" ON public.users;
DROP POLICY IF EXISTS "users_select_policy" ON public.users;
DROP POLICY IF EXISTS "users_insert_policy" ON public.users;
DROP POLICY IF EXISTS "users_update_policy" ON public.users;
DROP POLICY IF EXISTS "users_delete_policy" ON public.users;

-- Política de SELECT - qualquer usuário autenticado pode ver usuários
CREATE POLICY "users_select_policy" ON public.users
FOR SELECT TO authenticated USING (true);

-- Política de INSERT - permitir service_role e também inserção manual após signup
-- O usuário recém-criado tem auth.uid() disponível após o signUp
CREATE POLICY "users_insert_policy" ON public.users
FOR INSERT WITH CHECK (true);

-- Política de UPDATE - usuários podem atualizar próprio perfil
CREATE POLICY "users_update_policy" ON public.users
FOR UPDATE USING (auth.uid() = id);

-- Política de DELETE - apenas o próprio usuário pode excluir
CREATE POLICY "users_delete_policy" ON public.users
FOR DELETE USING (auth.uid() = id);

-- Corrigir políticas para companies - permitir inserção de novas empresas
DROP POLICY IF EXISTS "Owners can insert companies" ON public.companies;
DROP POLICY IF EXISTS "Anyone can read companies" ON public.companies;

-- Permitir leitura para todos
CREATE POLICY "companies_select_policy" ON public.companies
FOR SELECT USING (true);

-- Permitir inserção para usuários autenticados (o owner_id será o usuário logado)
CREATE POLICY "companies_insert_policy" ON public.companies
FOR INSERT TO authenticated WITH CHECK (true);

-- Permitir update para o owner ou service_role
CREATE POLICY "companies_update_policy" ON public.companies
FOR UPDATE USING (auth.uid() = owner_id OR auth.role() = 'service_role');

-- Corrigir políticas para couriers
DROP POLICY IF EXISTS "Anyone can read couriers" ON public.couriers;
DROP POLICY IF EXISTS "Service role can manage couriers" ON public.couriers;

-- Permitir leitura para todos
CREATE POLICY "couriers_select_policy" ON public.couriers
FOR SELECT USING (true);

-- Permitir inserção para usuários autenticados
CREATE POLICY "couriers_insert_policy" ON public.couriers
FOR INSERT TO authenticated WITH CHECK (true);

-- Permitir update para o próprio courier ou service_role
CREATE POLICY "couriers_update_policy" ON public.couriers
FOR UPDATE USING (auth.uid() = user_id OR auth.role() = 'service_role');

