-- Já aplicada em produção em 10/11/2026. Mantida para controle de versão.
-- Empresas de alimentação vendem por disponibilidade (products.is_available), não estoque.
create or replace function public.ce_food_service_uses_availability(p_company_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.companies c where c.id=p_company_id and lower(trim(coalesce(c.category,''))) in
 ('restaurante','marmitaria','lanchonete','pizzaria','padaria','cafeteria','bar','bares','sorveteria','açaiteria','acaiteria','delivery','comida','alimentacao','alimentação','hamburgueria','esfiharia','churrascaria','doceria'))
$$;
revoke all on function public.ce_food_service_uses_availability(uuid) from public, anon;
grant execute on function public.ce_food_service_uses_availability(uuid) to authenticated, service_role;

-- Adaptar, preservando as implementações oficiais existentes das funções:
-- private.canonicalize_order_item():
--   se NOT ce_food_service_uses_availability(product_row.company_id), validar estoque.
-- public.decrement_product_stock():
--   retornar NEW para produtos das empresas de alimentação sem efetuar baixa.
-- public.restore_stock_on_cancel():
--   não repor estoque para empresas que não controlam estoque.
-- public.ce_adjust_product_stock():
--   recusar ajustes de estoque para empresas de alimentação.
-- As quatro funções acima foram modificadas por migration aplicada no Supabase em 10/11/2026.
-- Para reconstruir o banco, esta migration adapta as funções existentes criadas pelas
-- migrations anteriores, falhando explicitamente se encontrar uma implementação desconhecida.

-- Ajusta as funções pré-existentes em qualquer instalação que já tenha as migrations base.
-- O SQL é idempotente: usa a versão exata do código anterior ou a versão já atualizada.
do $patch$
declare d text;
begin
 select pg_get_functiondef(p.oid) into d from pg_proc p
 join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname='decrement_product_stock' limit 1;
 if d is null then raise exception 'Function decrement_product_stock missing'; end if;
 if position('ce_food_service_uses_availability' in d)=0 then
  if position($old$if v_product.item_type = 'service' then return new; end if;$old$ in d)=0 then
    raise exception 'Unknown decrement_product_stock implementation'; end if;
  execute replace(d,$old$if v_product.item_type = 'service' then return new; end if;$old$,
  $new$if v_product.item_type = 'service' or public.ce_food_service_uses_availability(v_product.company_id) then return new; end if;$new$);
 end if;
 select pg_get_functiondef(p.oid) into d from pg_proc p
 join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname='restore_stock_on_cancel' limit 1;
 if d is null then raise exception 'Function restore_stock_on_cancel missing'; end if;
 if position('ce_food_service_uses_availability' in d)=0 then
  if position($old$where oi.order_id = new.id and p.item_type <> 'service'$old$ in d)=0 then
    raise exception 'Unknown restore_stock_on_cancel implementation'; end if;
  execute replace(d,$old$where oi.order_id = new.id and p.item_type <> 'service'$old$,
  $new$where oi.order_id = new.id and p.item_type <> 'service' and not public.ce_food_service_uses_availability(p.company_id)$new$);
 end if;
 select pg_get_functiondef(p.oid) into d from pg_proc p
 join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname='ce_adjust_product_stock' limit 1;
 if d is null then raise exception 'Function ce_adjust_product_stock missing'; end if;
 if position('ce_food_service_uses_availability' in d)=0 then
  if position($old$if v_product.item_type = 'service' then raise exception 'Serviços não possuem estoque.'; end if;$old$ in d)=0 then
    raise exception 'Unknown ce_adjust_product_stock implementation'; end if;
  execute replace(d,$old$if v_product.item_type = 'service' then raise exception 'Serviços não possuem estoque.'; end if;$old$,
  $new$if v_product.item_type = 'service' or public.ce_food_service_uses_availability(v_product.company_id) then raise exception 'Este estabelecimento gerencia disponibilidade, não estoque.'; end if;$new$);
 end if;
 select pg_get_functiondef(p.oid) into d from pg_proc p
 join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='private' and p.proname='canonicalize_order_item' limit 1;
 if d is null then raise exception 'Function canonicalize_order_item missing'; end if;
 if position('ce_food_service_uses_availability' in d)=0 then
  if position($old$if product_row.item_type <> 'service' and coalesce(product_row.stock, 0) < new.quantity then$old$ in d)=0 then
    raise exception 'Unknown canonicalize_order_item implementation'; end if;
  execute replace(d,$old$if product_row.item_type <> 'service' and coalesce(product_row.stock, 0) < new.quantity then$old$,
  $new$if product_row.item_type <> 'service' and not public.ce_food_service_uses_availability(product_row.company_id) and coalesce(product_row.stock, 0) < new.quantity then$new$);
 end if;
end
$patch$;
