CREATE OR REPLACE FUNCTION private.canonicalize_order_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  product_row public.products%rowtype;
  order_company uuid;
  variation_adjustment numeric := 0;
  addon_total numeric := 0;
  requested_addons integer := 0;
  matched_addons integer := 0;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' then return new; end if;
  if new.quantity is null or new.quantity < 1 or new.quantity > 100 then
    raise exception using errcode = '22023', message = 'Quantidade inválida.';
  end if;
  select * into product_row from public.products where id = new.product_id and is_available = true;
  select company_id into order_company from public.orders where id = new.order_id and client_id = auth.uid();
  if product_row.id is null or order_company is null or product_row.company_id <> order_company then
    raise exception using errcode = '42501', message = 'Produto inválido para este pedido.';
  end if;
  if product_row.item_type <> 'service' and not public.ce_food_service_uses_availability(product_row.company_id) and coalesce(product_row.stock, 0) < new.quantity and not exists (select 1 from public.product_variations v where v.id=new.variation_id and v.product_id=new.product_id and v.stock is not null) then
    raise exception using errcode = '23514', message = 'Estoque insuficiente.';
  end if;
  if new.variation_id is not null then
    select price_adjustment into variation_adjustment from public.product_variations
    where id = new.variation_id and product_id = new.product_id and is_available = true;
    if variation_adjustment is null then
      raise exception using errcode = '22023', message = 'Variação inválida ou indisponível.';
    end if;
  end if;
  if jsonb_typeof(coalesce(new.addons, '[]'::jsonb)) <> 'array' then
    raise exception using errcode = '22023', message = 'Adicionais inválidos.';
  end if;
  select count(*) into requested_addons from jsonb_array_elements(coalesce(new.addons, '[]'::jsonb));
  -- Contar e somar por porção (duplicatas de proteína também têm preço).
  select count(a.id), coalesce(sum(a.price), 0)
    into matched_addons, addon_total
    from jsonb_array_elements(coalesce(new.addons, '[]'::jsonb)) chosen(value)
    left join public.product_addons a
      on a.id::text=chosen.value->>'id'
      and a.product_id=new.product_id and a.is_available=true;
  if matched_addons <> requested_addons then
    raise exception using errcode = '22023', message = 'Um ou mais adicionais são inválidos ou indisponíveis.';
  end if;
  new.price := round((product_row.price + coalesce(variation_adjustment, 0) + addon_total)::numeric, 2);
  return new;
end;
$function$;


CREATE OR REPLACE FUNCTION private.ce_guard_reserved_variation_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog','public','private' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM private.ce_variation_inventory_events e WHERE e.order_item_id=OLD.id AND e.action='reserved')
 AND NOT EXISTS(SELECT 1 FROM private.ce_variation_inventory_events e WHERE e.order_item_id=OLD.id AND e.action='released') THEN
 RAISE EXCEPTION 'Variação com reserva de estoque; cancele o pedido antes de alterar ou remover o item' USING ERRCODE='23514';
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS ce_guard_reserved_variation_mutation ON public.order_items;
CREATE TRIGGER ce_guard_reserved_variation_mutation BEFORE UPDATE OF quantity,product_id,variation_id OR DELETE ON public.order_items
FOR EACH ROW EXECUTE FUNCTION private.ce_guard_reserved_variation_mutation();
REVOKE ALL ON FUNCTION private.ce_guard_reserved_variation_mutation() FROM PUBLIC,anon,authenticated;
