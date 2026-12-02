-- Configuracao idempotente; minimo estritamente maior que R$ 50,00.
-- Executado em producao em 10/11/2026.
update public.platform_settings
set minimum_courier_withdrawal = 50.01
where minimum_courier_withdrawal is distinct from 50.01;
