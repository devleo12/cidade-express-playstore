-- O cancelamento passa pela Edge Function cancel-order, que valida o papel,
-- posse do pedido e transicao de status usando service_role no servidor.
-- Nenhum grant de UPDATE em orders e aberto ao navegador.
COMMENT ON TABLE public.orders IS 'Cancelamento e transicoes sensiveis devem usar os fluxos autorizados das Edge Functions.';

