-- Corrige HTTP 403 ao abrir detalhes de pedidos depois da introducao
-- de agendamentos de servico.
--
-- A migration 20260923184127 adicionou scheduled_start_at e
-- scheduled_end_at, mas o papel authenticated usa privilegios por coluna
-- em public.orders e essas duas colunas nao foram adicionadas ao GRANT.
-- O PostgREST rejeita toda a consulta quando qualquer coluna solicitada
-- nao possui privilegio, mesmo que a RLS permita a linha ao administrador.
--
-- Mantemos pickup_code e delivery_code protegidos; nenhuma permissao ampla
-- (GRANT SELECT ON orders) e concedida aqui.

GRANT SELECT (scheduled_start_at, scheduled_end_at, service_timezone)
  ON public.orders TO authenticated;

-- O frontend pode criar pedidos de servico diretamente via Data API.
-- Autoriza apenas as colunas de agendamento adicionadas ao fluxo, mantendo
-- os demais controles por coluna, RLS e trigger de validacao existentes.
GRANT INSERT (scheduled_start_at, scheduled_end_at, service_timezone)
  ON public.orders TO authenticated;

NOTIFY pgrst, 'reload schema';

