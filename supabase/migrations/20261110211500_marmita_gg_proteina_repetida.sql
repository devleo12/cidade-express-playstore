-- Regra: marmitas P/M/G = 1 porção; GG = exatamente 2 porções,
-- permitindo 2x do mesmo adicional somente quando for mistura da GG.
-- O servidor precifica cada entrada do array de addons separadamente.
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
  if product_row.item_type <> 'service' and not public.ce_food_service_uses_availability(product_row.company_id) and coalesce(product_row.stock, 0) < new.quantity then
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

CREATE OR REPLACE FUNCTION public.ce_check_comzyra_meal_order_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meal jsonb;
  required_count integer;
  actual_count integer;
  eligible_count integer;
  listed_count integer;
  group_info jsonb;
  max_group integer;
  min_group integer;
  used_group integer;
  mix_group_id text;
begin
 if new.product_id is null then return new; end if;
 select image_meta->'meal' into meal from public.products where id=new.product_id;
 if meal is null or coalesce((meal->>'enabled')::boolean,false)=false then return new; end if;
 required_count:=coalesce((meal->>'required_mixtures')::integer,0);
 if required_count not in (1,2) then raise exception 'MARMITA_SEM_REGRA_DE_MISTURAS'; end if;
 if coalesce(jsonb_typeof(new.addons),'null')<>'array' then raise exception 'MARMITA_MISTURAS_OBRIGATORIAS'; end if;
 select count(*) into actual_count
 from jsonb_array_elements(new.addons) addon
 where addon->>'id' in (select jsonb_array_elements_text(coalesce(meal->'addon_ids','[]'::jsonb)));
 -- Repetir proteína apenas na GG e apenas dentre misturas permitidas.
 if exists (
   select 1 from jsonb_array_elements(new.addons) x
   group by x->>'id' having count(*)>1
     and (coalesce(meal->>'size','')<>'GG' or required_count<>2
       or (x->>'id') not in (select jsonb_array_elements_text(coalesce(meal->'addon_ids','[]'::jsonb))))
 ) then
   raise exception 'REPETICAO_NAO_PERMITIDA_NESTA_MARMITA';
 end if;
 if actual_count<>required_count then
   raise exception 'MARMITA_MISTURAS_INCORRETAS: escolha % mistura(s)',required_count;
 end if;
 select count(*) into eligible_count
 from jsonb_array_elements(new.addons) elem
 join public.product_addons a on a.id::text=elem->>'id'
  and a.product_id=new.product_id and a.is_available=true
  and a.id::text in (select jsonb_array_elements_text(coalesce(meal->'addon_ids','[]'::jsonb)));
 if eligible_count<>required_count then raise exception 'MARMITA_MISTURA_INDISPONIVEL'; end if;
 mix_group_id:=coalesce(meal->>'mix_group_id','');
 for group_info in select value from jsonb_array_elements(coalesce(
   (select image_meta->'groups' from public.products where id=new.product_id),'[]'::jsonb))
 loop
   if jsonb_typeof(group_info->'addon_ids')<>'array' then continue; end if;
   min_group:=greatest(0,coalesce((group_info->>'minimum')::integer,0));
   max_group:=greatest(1,coalesce((group_info->>'maximum')::integer,50));
   if group_info->>'id'=mix_group_id then
     min_group:=required_count; max_group:=required_count;
   end if;
   select count(*) into used_group from jsonb_array_elements(new.addons) a
   where a->>'id' in (select jsonb_array_elements_text(group_info->'addon_ids'));
   if group_info->>'id'<>mix_group_id and exists (
     select 1 from jsonb_array_elements(new.addons) x
     where x->>'id' in (select jsonb_array_elements_text(group_info->'addon_ids'))
     group by x->>'id' having count(*)>1
   ) then
     raise exception 'OPCAO_REPETIDA_NAO_PERMITIDA: %',coalesce(group_info->>'name','grupo');
   end if;
   if used_group < min_group or used_group > max_group then
     raise exception 'LIMITE_DE_OPCOES: %, escolha de % ate %',coalesce(group_info->>'name','grupo'),min_group,max_group;
   end if;
 end loop;
 return new;
end $function$;
