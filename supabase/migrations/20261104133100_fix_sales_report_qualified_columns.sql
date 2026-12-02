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
  select c.id into v_company_id
    from public.companies c
    where c.owner_id = auth.uid()
    order by c.created_at limit 1;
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
