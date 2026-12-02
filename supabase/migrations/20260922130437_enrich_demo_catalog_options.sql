-- Enriquece apenas o catálogo fictício. Empresas reais possuem owner_id.
update public.products p
set
  item_type = case when c.category = 'servicos' then 'service' else 'product' end,
  unit_label = case
    when c.category = 'servicos' then 'serviço'
    when c.category = 'vestuario' then 'peça'
    when c.category = 'calcados' then 'par'
    else 'unidade'
  end,
  service_duration_minutes = case when c.category = 'servicos' then 60 else null end
from public.companies c
where c.id = p.company_id
  and c.owner_id is null
  and c.name like '%Cidade Teste%';

with variation_specs(category, name, price_adjustment, position) as (
  values
    ('lanchonete', 'Pequeno', 0::numeric, 0), ('lanchonete', 'Médio', 4, 1), ('lanchonete', 'Grande', 8, 2),
    ('restaurante', 'Marmita pequena', 0, 0), ('restaurante', 'Marmita média', 6, 1), ('restaurante', 'Marmita grande', 12, 2),
    ('padaria', 'Individual', 0, 0), ('padaria', 'Médio', 5, 1), ('padaria', 'Família', 12, 2),
    ('sorvetes', '300 ml', 0, 0), ('sorvetes', '500 ml', 7, 1), ('sorvetes', '700 ml', 13, 2),
    ('vestuario', 'PP', 0, 0), ('vestuario', 'P', 0, 1), ('vestuario', 'M', 0, 2),
    ('vestuario', 'G', 0, 3), ('vestuario', 'GG', 0, 4), ('vestuario', 'XG', 3, 5),
    ('calcados', '34', 0, 0), ('calcados', '35', 0, 1), ('calcados', '36', 0, 2),
    ('calcados', '37', 0, 3), ('calcados', '38', 0, 4), ('calcados', '39', 0, 5),
    ('calcados', '40', 0, 6), ('calcados', '41', 0, 7), ('calcados', '42', 0, 8),
    ('calcados', '43', 0, 9), ('calcados', '44', 0, 10),
    ('servicos', 'Atendimento básico', 0, 0), ('servicos', 'Atendimento completo', 80, 1),
    ('servicos', 'Atendimento urgente', 150, 2)
)
insert into public.product_variations
  (id, product_id, name, price_adjustment, is_available, position)
select gen_random_uuid(), p.id, s.name, s.price_adjustment, true, s.position
from public.products p
join public.companies c on c.id = p.company_id
join variation_specs s on s.category = c.category
where c.owner_id is null
  and c.name like '%Cidade Teste%'
  and not exists (
    select 1 from public.product_variations current_option
    where current_option.product_id = p.id
      and lower(current_option.name) = lower(s.name)
  );

with addon_specs(category, name, price, position) as (
  values
    ('lanchonete', 'Queijo extra', 3::numeric, 0), ('lanchonete', 'Bacon', 4, 1),
    ('lanchonete', 'Ovo', 2.5, 2), ('lanchonete', 'Batata frita', 7, 3),
    ('lanchonete', 'Molho especial', 2, 4), ('lanchonete', 'Refrigerante lata', 6, 5),
    ('restaurante', 'Ovo frito', 3, 0), ('restaurante', 'Porção extra de carne', 9, 1),
    ('restaurante', 'Salada extra', 5, 2), ('restaurante', 'Feijão extra', 4, 3),
    ('restaurante', 'Talheres descartáveis', 1, 4),
    ('padaria', 'Recheio extra', 4, 0), ('padaria', 'Queijo extra', 3, 1),
    ('padaria', 'Embalagem para presente', 5, 2),
    ('sorvetes', 'Leite condensado', 3, 0), ('sorvetes', 'Granola', 2.5, 1),
    ('sorvetes', 'Paçoca', 2.5, 2), ('sorvetes', 'Morango', 4, 3),
    ('sorvetes', 'Nutella', 6, 4),
    ('vestuario', 'Embalagem para presente', 6, 0), ('vestuario', 'Ajuste simples', 15, 1),
    ('calcados', 'Embalagem para presente', 6, 0), ('calcados', 'Palmilha extra', 18, 1),
    ('servicos', 'Atendimento fora do horário', 80, 0), ('servicos', 'Deslocamento', 35, 1),
    ('servicos', 'Material adicional', 50, 2), ('servicos', 'Retorno prioritário', 45, 3)
)
insert into public.product_addons
  (id, product_id, name, price, is_available, position)
select gen_random_uuid(), p.id, s.name, s.price, true, s.position
from public.products p
join public.companies c on c.id = p.company_id
join addon_specs s on s.category = c.category
where c.owner_id is null
  and c.name like '%Cidade Teste%'
  and not exists (
    select 1 from public.product_addons current_addon
    where current_addon.product_id = p.id
      and lower(current_addon.name) = lower(s.name)
  );

