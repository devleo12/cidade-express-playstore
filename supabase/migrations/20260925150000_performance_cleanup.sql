-- Indices alinhados aos filtros reais do frontend e das policies RLS.
create index if not exists orders_company_status_created_idx
  on public.orders(company_id, status, created_at desc);
create index if not exists orders_client_created_idx
  on public.orders(client_id, created_at desc);
create index if not exists orders_courier_active_idx
  on public.orders(courier_id, status, updated_at desc)
  where courier_id is not null;
create index if not exists order_items_order_idx on public.order_items(order_id);
create index if not exists companies_owner_idx on public.companies(owner_id);
create index if not exists couriers_user_idx on public.couriers(user_id);
create index if not exists users_type_idx on public.users(user_type);
create index if not exists notifications_user_created_idx
  on public.notifications(user_id, created_at desc);

-- Agregacao no banco: evita baixar tabelas inteiras a cada abertura do painel.
create or replace function public.get_admin_dashboard_stats()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito a administradores' using errcode = '42501';
  end if;

  with bounds as (
    select date_trunc('day', now()) as today,
           date_trunc('day', now()) - interval '1 day' as yesterday,
           date_trunc('day', now()) - interval '7 days' as week_ago,
           date_trunc('month', now()) as month_start
  ), fee as (
    select coalesce(platform_fee_percent, 10)::numeric as pct
    from public.platform_settings order by updated_at desc limit 1
  )
  select jsonb_build_object(
    'users', jsonb_build_object(
      'total', count(*) filter (where u.id is not null),
      'clients', count(*) filter (where u.user_type='client'),
      'companies', count(*) filter (where u.user_type='company'),
      'couriers', count(*) filter (where u.user_type='courier')
    ),
    'orders', (select jsonb_build_object(
      'today', count(*) filter (where o.created_at >= b.today),
      'yesterday', count(*) filter (where o.created_at >= b.yesterday and o.created_at < b.today),
      'pending', count(*) filter (where o.status in ('pending','paid','accepted_by_store','preparing')),
      'inProgress', count(*) filter (where o.status in ('waiting_courier','on_delivery','picked_up')),
      'delivered', count(*) filter (where o.status='delivered'),
      'cancelled', count(*) filter (where o.status='cancelled')
    ) from public.orders o cross join bounds b),
    'revenue', (select jsonb_build_object(
      'today', coalesce(sum(o.total_price) filter (where o.status='delivered' and o.created_at >= b.today),0),
      'yesterday', coalesce(sum(o.total_price) filter (where o.status='delivered' and o.created_at >= b.yesterday and o.created_at < b.today),0),
      'week', coalesce(sum(o.total_price) filter (where o.status='delivered' and o.created_at >= b.week_ago),0),
      'month', coalesce(sum(o.total_price) filter (where o.status='delivered' and o.created_at >= b.month_start),0),
      'platformFees', coalesce(sum((o.total_price-coalesce(o.delivery_fee,0)) * f.pct/100)
        filter (where o.status='delivered'),0)
    ) from public.orders o cross join bounds b cross join fee f),
    'pendingApprovals', jsonb_build_object(
      'companies', (select count(*) from public.companies where status='pendente'),
      'couriers', (select count(*) from public.couriers where approval_status='pendente')
    )
  ) into result
  from public.users u;

  return result;
end;
$$;

revoke all on function public.get_admin_dashboard_stats() from public, anon;
grant execute on function public.get_admin_dashboard_stats() to authenticated;

analyze public.orders;
analyze public.order_items;
analyze public.companies;
analyze public.couriers;
analyze public.users;
analyze public.notifications;

-- Recarrega o cache de schema do PostgREST. Nao reinicia o banco e nao apaga dados.
notify pgrst, 'reload schema';

