-- Reclassify the establishments identified in the category audit.
with corrections(name, prior_category, new_category, store_status) as (
  values
    ('EL CHAVO TABACARIA', 'bebidas', 'tabacaria', 'aprovado'),
    ('DOMÍNIO INFORMATICA', 'eletronicos', 'informatica', 'aprovado'),
    ('DalilaMINIFEST', 'outro', 'papelaria', 'aprovado'),
    ('Bel e Andréia Confeitaria', 'padaria', 'confeitaria', 'aprovado'),
    ('A RURALISTA AGRO-PECUARIA LTDA', 'petshop', 'agropecuaria', 'aprovado'),
    ('AGROTETO LTDA', 'petshop', 'agropecuaria', 'aprovado'),
    ('BALBINO CORRÊA ADVOCACIA', 'servicos', 'advocacia', 'aprovado'),
    ('MILANEZ FRIOS', 'mercado', 'frios', 'aprovado'),
    ('G S BEZERRA MINIMERCADOS', 'limpeza', 'mercado', 'bloqueado'),
    ('ELEICAO 2020 GEDEON SOUSA BARROS PREFEITO', 'mercado', 'outro', 'bloqueado')
)
update public.companies c
set category = correction.new_category
from corrections correction
where trim(c.name) = correction.name and c.category = correction.prior_category
  and c.status = correction.store_status;

-- Preserve historical registration values that have a direct equivalent.
update public.companies c
set category = aliases.category
from (values ('supermercado','mercado'), ('electronics','eletronicos'),
             ('clothing','vestuario'), ('flowers','flores'), ('gifts','presentes'),
             ('pets','petshop'), ('autopcas','autopecas'), ('autopeças','autopecas'),
             ('doceria','confeitaria')) as aliases(previous, category)
where lower(trim(c.category)) = aliases.previous;

alter table public.companies add constraint ce_company_business_category_check
  check (category is not null and category in (
      'restaurante', 'lanchonete', 'padaria', 'confeitaria', 'mercado', 'frios',
      'farmacia', 'petshop', 'agropecuaria', 'eletronicos', 'vestuario', 'calcados',
      'brinquedos', 'livraria', 'papelaria', 'flores', 'presentes', 'beleza',
      'autopecas', 'ferragens', 'construcao', 'esportes', 'moveis', 'informatica',
      'optica', 'joias', 'conveniencia', 'bebidas', 'tabacaria', 'variedades',
      'acougue', 'hortifruti', 'sorvetes', 'combustivel', 'servicos', 'advocacia',
      'contabilidade', 'consultoria', 'encanador', 'eletricista', 'manutencao', 'limpeza',
      'profissional_liberal', 'outro'
  )) not valid;

-- Keep the production food availability rule when moving a bakery to confectionery.
create or replace function public.ce_food_service_uses_availability(p_company_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.companies c where c.id=p_company_id and lower(trim(coalesce(c.category,''))) in
 ('restaurante','marmitaria','lanchonete','pizzaria','padaria','cafeteria','bar','bares','sorveteria','açaiteria','acaiteria','delivery','comida','alimentacao','alimentação','hamburgueria','esfiharia','churrascaria','doceria','confeitaria'))
$$;
