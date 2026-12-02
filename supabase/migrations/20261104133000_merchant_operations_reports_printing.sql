-- Operacao do lojista: estoque auditavel, relatorios e impressao sem duplicidade.

alter table public.products
  add column if not exists low_stock_threshold integer not null default 5;

alter table public.products drop constraint if exists products_low_stock_threshold_check;
alter table public.products
  add constraint products_low_stock_threshold_check check (low_stock_threshold >= 0);

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  movement_type text not null check (movement_type in ('sale','cancellation','manual','initial')),
  quantity_delta integer not null check (quantity_delta <> 0),
  stock_before integer not null check (stock_before >= 0),
  stock_after integer not null check (stock_after >= 0),
  reason text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists inventory_movements_company_created_idx
  on public.inventory_movements(company_id, created_at desc);
create index if not exists inventory_movements_product_created_idx
  on public.inventory_movements(product_id, created_at desc);

alter table public.inventory_movements enable row level security;
drop policy if exists inventory_movements_select_merchant on public.inventory_movements;
create policy inventory_movements_select_merchant on public.inventory_movements
for select to authenticated using (public.owns_company(company_id) or public.is_admin());

revoke all on public.inventory_movements from anon;
grant select on public.inventory_movements to authenticated;

create or replace function public.decrement_product_stock()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product public.products%rowtype;
  v_after integer;
begin
  select * into v_product from public.products where id = new.product_id for update;
  if not found then
    raise exception 'Produto não encontrado.' using errcode = 'P0001';
  end if;
  if v_product.item_type = 'service' then return new; end if;
  if coalesce(v_product.stock, 0) < new.quantity then
    raise exception 'Estoque insuficiente para %. Disponível: %, solicitado: %.',
      v_product.name, coalesce(v_product.stock, 0), new.quantity using errcode = 'P0001';
  end if;
  v_after := coalesce(v_product.stock, 0) - new.quantity;
  update public.products
     set stock = v_after,
         is_available = case when v_after = 0 then false else is_available end
   where id = new.product_id;
  insert into public.inventory_movements
    (company_id, product_id, order_id, movement_type, quantity_delta, stock_before, stock_after, reason, created_by)
  values
    (v_product.company_id, v_product.id, new.order_id, 'sale', -new.quantity,
     coalesce(v_product.stock, 0), v_after, 'Reserva automática do pedido', auth.uid());
  return new;
end;
$$;

create or replace function public.restore_stock_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item record;
  v_before integer;
  v_after integer;
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    for v_item in
      select oi.product_id, sum(oi.quantity)::integer quantity
      from public.order_items oi
      join public.products p on p.id = oi.product_id
      where oi.order_id = new.id and p.item_type <> 'service'
      group by oi.product_id
    loop
      select coalesce(stock, 0) into v_before
        from public.products where id = v_item.product_id for update;
      v_after := v_before + v_item.quantity;
      update public.products set stock = v_after where id = v_item.product_id;
      insert into public.inventory_movements
        (company_id, product_id, order_id, movement_type, quantity_delta, stock_before, stock_after, reason, created_by)
      select p.company_id, p.id, new.id, 'cancellation', v_item.quantity,
             v_before, v_after, 'Reposição automática por cancelamento', auth.uid()
      from public.products p where p.id = v_item.product_id;
    end loop;
  end if;
  return new;
end;
$$;

-- Funções de gatilho nunca devem ser chamadas diretamente pela API.
revoke all on function public.decrement_product_stock() from public, anon, authenticated;
revoke all on function public.restore_stock_on_cancel() from public, anon, authenticated;

create or replace function public.ce_adjust_product_stock(
  p_product_id uuid,
  p_delta integer,
  p_reason text default null
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product public.products%rowtype;
  v_after integer;
begin
  if p_delta = 0 then raise exception 'Informe uma quantidade diferente de zero.'; end if;
  select * into v_product from public.products where id = p_product_id for update;
  if not found or not (public.owns_company(v_product.company_id) or public.is_admin()) then
    raise exception 'Produto não encontrado ou sem permissão.' using errcode = '42501';
  end if;
  if v_product.item_type = 'service' then raise exception 'Serviços não possuem estoque.'; end if;
  v_after := coalesce(v_product.stock, 0) + p_delta;
  if v_after < 0 then raise exception 'A saída é maior que o estoque disponível (%).', coalesce(v_product.stock, 0); end if;
  update public.products
     set stock = v_after,
         is_available = case when v_after = 0 then false else is_available end
   where id = p_product_id;
  insert into public.inventory_movements
    (company_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason, created_by)
  values
    (v_product.company_id, p_product_id, 'manual', p_delta, coalesce(v_product.stock, 0), v_after,
     nullif(trim(p_reason), ''), auth.uid());
  return v_after;
end;
$$;

revoke all on function public.ce_adjust_product_stock(uuid, integer, text) from public, anon;
grant execute on function public.ce_adjust_product_stock(uuid, integer, text) to authenticated;

create table if not exists public.order_print_claims (
  order_id uuid primary key references public.orders(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  device_id text not null,
  claimed_by uuid references auth.users(id) on delete set null,
  claimed_at timestamptz not null default now()
);
alter table public.order_print_claims enable row level security;
drop policy if exists order_print_claims_select_merchant on public.order_print_claims;
create policy order_print_claims_select_merchant on public.order_print_claims
for select to authenticated using (public.owns_company(company_id) or public.is_admin());
revoke all on public.order_print_claims from anon, authenticated;
grant select on public.order_print_claims to authenticated;

create or replace function public.ce_claim_order_print(p_order_id uuid, p_device_id text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid;
  v_device text;
begin
  if nullif(trim(p_device_id), '') is null then raise exception 'Dispositivo de impressão inválido.'; end if;
  select company_id into v_company_id from public.orders where id = p_order_id;
  if v_company_id is null or not (public.owns_company(v_company_id) or public.is_admin()) then
    raise exception 'Pedido não encontrado ou sem permissão.' using errcode = '42501';
  end if;
  insert into public.order_print_claims(order_id, company_id, device_id, claimed_by)
  values (p_order_id, v_company_id, left(trim(p_device_id), 160), auth.uid())
  on conflict (order_id) do nothing;
  select device_id into v_device from public.order_print_claims where order_id = p_order_id;
  return v_device = left(trim(p_device_id), 160);
end;
$$;
revoke all on function public.ce_claim_order_print(uuid, text) from public, anon;
grant execute on function public.ce_claim_order_print(uuid, text) to authenticated;

create or replace function public.ce_company_sales_report(p_from timestamptz, p_to timestamptz)
returns table (
  order_id uuid, created_at timestamptz, status text, payment_status text, payment_method text,
  gross_total numeric, products_total numeric, delivery_fee numeric, platform_fee numeric,
  provider_fee numeric, discounts numeric, refunds numeric, store_net numeric
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_company_id uuid;
begin
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'Período inválido.'; end if;
  if p_to - p_from > interval '370 days' then raise exception 'O período máximo é de 370 dias.'; end if;
  select c.id into v_company_id from public.companies c where c.owner_id = auth.uid() order by c.created_at limit 1;
  if v_company_id is null then raise exception 'Empresa não encontrada.' using errcode = '42501'; end if;
  return query
  select o.id, o.created_at, o.status, o.payment_status, coalesce(o.payment_method, p.payment_method::text),
         coalesce(p.amount, o.gross_total, o.total_price),
         coalesce(o.subtotal_products, o.total_price - coalesce(o.delivery_fee,0)),
         coalesce(o.delivery_fee,0), coalesce(o.platform_fee,0), coalesce(o.provider_fee,0),
         coalesce(o.discount_amount,0) + coalesce(o.discount,0), coalesce(o.refund_total,0),
         coalesce(o.store_net, o.total_price - coalesce(o.platform_fee,0) - coalesce(o.provider_fee,0) - coalesce(o.refund_total,0))
  from public.orders o
  left join lateral (
    select pay.amount, pay.payment_method from public.payments pay
    where pay.order_id = o.id order by pay.created_at desc limit 1
  ) p on true
  where o.company_id = v_company_id
    and o.created_at >= p_from and o.created_at < p_to
    and (o.payment_status = 'paid' or o.status = 'delivered')
    and o.status <> 'cancelled'
  order by o.created_at desc;
end;
$$;
revoke all on function public.ce_company_sales_report(timestamptz, timestamptz) from public, anon;
grant execute on function public.ce_company_sales_report(timestamptz, timestamptz) to authenticated;

comment on function public.ce_company_sales_report(timestamptz, timestamptz)
is 'Relatório financeiro da empresa autenticada; usa valores persistidos da cobrança e do split.';
