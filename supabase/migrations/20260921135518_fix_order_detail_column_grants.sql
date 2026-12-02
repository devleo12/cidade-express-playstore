-- O detalhe do pedido usa os dados públicos da loja no relacionamento
-- companies. O grant anterior liberava apenas id/name e fazia o PostgREST
-- responder 403 quando a consulta incluía logo, telefone ou endereço.
GRANT SELECT (id, name, logo_url, phone, address, latitude, longitude) ON public.companies TO authenticated;

-- Itens e produtos exibem apenas dados de catálogo; códigos antifraude não
-- pertencem a essas tabelas e continuam protegidos.
GRANT SELECT (id, name, image) ON public.products TO authenticated;
GRANT SELECT (id, order_id, product_id, quantity, price) ON public.order_items TO authenticated;

