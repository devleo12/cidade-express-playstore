-- Cidade Express Envios: dados operacionais, pagamento declarado e confirmação antifraude.

alter table public.delivery_requests
  add column if not exists product_description text,
  add column if not exists quantity integer not null default 1,
  add column if not exists package_type text not null default 'parcel',
  add column if not exists package_weight_kg numeric(8,3),
  add column if not exists merchandise_value numeric(12,2) not null default 0,
  add column if not exists merchandise_payment_method text not null default 'already_paid',
  add column if not exists merchandise_payment_status text not null default 'paid',
  add column if not exists delivery_fee_payer text not null default 'company',
  add column if not exists delivery_fee_payment_method text not null default 'company_account',
  add column if not exists delivery_fee_payment_status text not null default 'pending',
  add column if not exists idempotency_key uuid,
  add column if not exists cancellation_reason text;

alter table public.delivery_requests drop constraint if exists delivery_requests_quantity_check;
alter table public.delivery_requests add constraint delivery_requests_quantity_check check (quantity between 1 and 9999);
alter table public.delivery_requests drop constraint if exists delivery_requests_package_type_check;
alter table public.delivery_requests add constraint delivery_requests_package_type_check check (package_type in ('document','parcel','food','fragile','other'));
alter table public.delivery_requests drop constraint if exists delivery_requests_weight_check;
alter table public.delivery_requests add constraint delivery_requests_weight_check check (package_weight_kg is null or package_weight_kg between 0.01 and 999);
alter table public.delivery_requests drop constraint if exists delivery_requests_merchandise_value_check;
alter table public.delivery_requests add constraint delivery_requests_merchandise_value_check check (merchandise_value between 0 and 1000000);
alter table public.delivery_requests drop constraint if exists delivery_requests_merchandise_payment_method_check;
alter table public.delivery_requests add constraint delivery_requests_merchandise_payment_method_check
  check (merchandise_payment_method in ('already_paid','cash_on_delivery','card_on_delivery','pix_on_delivery'));
alter table public.delivery_requests drop constraint if exists delivery_requests_merchandise_payment_status_check;
alter table public.delivery_requests add constraint delivery_requests_merchandise_payment_status_check
  check (merchandise_payment_status in ('paid','pending_collection','received'));
alter table public.delivery_requests drop constraint if exists delivery_requests_fee_payer_check;
alter table public.delivery_requests add constraint delivery_requests_fee_payer_check check (delivery_fee_payer in ('company','recipient'));
alter table public.delivery_requests drop constraint if exists delivery_requests_fee_method_check;
alter table public.delivery_requests add constraint delivery_requests_fee_method_check
  check (delivery_fee_payment_method in ('company_account','cash_on_delivery','pix_on_delivery'));
alter table public.delivery_requests drop constraint if exists delivery_requests_fee_status_check;
alter table public.delivery_requests add constraint delivery_requests_fee_status_check
  check (delivery_fee_payment_status in ('pending','received','settled','failed'));

create unique index if not exists delivery_requests_company_idempotency_idx
  on public.delivery_requests(company_id,idempotency_key) where idempotency_key is not null;

-- Hashes de código não podem sair pelo Data API. As demais colunas seguem protegidas por RLS.
revoke all on public.delivery_requests from anon;
revoke select on public.delivery_requests from authenticated;
grant select (
  id,company_id,city_id,courier_id,external_reference,recipient_name,recipient_phone,
  pickup_address,pickup_latitude,pickup_longitude,delivery_address,delivery_latitude,delivery_longitude,
  route_distance_km,route_duration_minutes,route_source,quoted_fee,charged_fee,status,notes,
  accepted_at,picked_up_at,delivered_at,created_at,updated_at,product_description,quantity,
  package_type,package_weight_kg,merchandise_value,merchandise_payment_method,
  merchandise_payment_status,delivery_fee_payer,delivery_fee_payment_method,
  delivery_fee_payment_status,idempotency_key,cancellation_reason
) on public.delivery_requests to authenticated;

create or replace function public.ce_available_delivery_requests()
returns table(id uuid, company_name text, pickup_address text, route_distance_km numeric,
  route_duration_minutes integer, quoted_fee numeric, product_description text, quantity integer,
  package_type text, package_weight_kg numeric, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare v_courier public.couriers%rowtype; v_city uuid;
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  select * into v_courier from public.couriers where user_id=auth.uid();
  if not found or v_courier.approval_status <> 'aprovado' or v_courier.availability_status <> 'online' then
    raise exception 'Entregador precisa estar aprovado e online';
  end if;
  select u.city_id into v_city from public.users u where u.id=auth.uid();
  return query select r.id,c.name,r.pickup_address,r.route_distance_km,r.route_duration_minutes,
    r.quoted_fee,r.product_description,r.quantity,r.package_type,r.package_weight_kg,r.created_at
  from public.delivery_requests r join public.companies c on c.id=r.company_id
  where r.city_id=v_city and r.status='waiting_courier' and r.courier_id is null
  order by r.created_at;
end; $$;

create or replace function public.ce_accept_delivery_request(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_courier public.couriers%rowtype; v_city uuid; v_request public.delivery_requests%rowtype;
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  select * into v_courier from public.couriers where user_id=auth.uid() for update;
  if not found or v_courier.approval_status <> 'aprovado' or v_courier.availability_status <> 'online' then raise exception 'Entregador indisponível'; end if;
  select u.city_id into v_city from public.users u where u.id=auth.uid();
  update public.delivery_requests set courier_id=v_courier.id,status='assigned',accepted_at=now(),updated_at=now()
    where id=p_request_id and city_id=v_city and status='waiting_courier' and courier_id is null
    returning * into v_request;
  if not found then raise exception 'Entrega não está mais disponível'; end if;
  update public.couriers set availability_status='busy',updated_at=now() where id=v_courier.id;
  return jsonb_build_object('id',v_request.id,'status',v_request.status);
end; $$;

create or replace function public.ce_confirm_delivery_request_pickup(p_request_id uuid,p_code text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_request public.delivery_requests%rowtype; v_courier uuid;
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  select id into v_courier from public.couriers where user_id=auth.uid();
  select * into v_request from public.delivery_requests where id=p_request_id for update;
  if not found or v_request.courier_id is distinct from v_courier or v_request.status <> 'assigned' then raise exception 'Coleta indisponível'; end if;
  if p_code !~ '^\d{6}$' or v_request.pickup_code_hash is distinct from encode(extensions.digest(p_code,'sha256'),'hex') then return false; end if;
  update public.delivery_requests set status='picked_up',picked_up_at=now(),updated_at=now() where id=p_request_id;
  return true;
end; $$;

create or replace function public.ce_confirm_delivery_request_delivery(p_request_id uuid,p_code text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_request public.delivery_requests%rowtype; v_courier uuid; v_owner uuid;
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  select id into v_courier from public.couriers where user_id=auth.uid();
  select * into v_request from public.delivery_requests where id=p_request_id for update;
  if not found or v_request.courier_id is distinct from v_courier or v_request.status not in ('picked_up','in_transit') then raise exception 'Entrega indisponível'; end if;
  if p_code !~ '^\d{6}$' or v_request.delivery_code_hash is distinct from encode(extensions.digest(p_code,'sha256'),'hex') then return false; end if;
  update public.delivery_requests set status='delivered',delivered_at=now(),updated_at=now(),
    merchandise_payment_status=case when merchandise_payment_status='pending_collection' then 'received' else merchandise_payment_status end,
    delivery_fee_payment_status=case when delivery_fee_payer='recipient' and delivery_fee_payment_status='pending' then 'received' else delivery_fee_payment_status end
    where id=p_request_id;
  update public.couriers set availability_status='online',updated_at=now() where id=v_courier;
  select owner_id into v_owner from public.companies where id=v_request.company_id;
  if v_owner is not null then insert into public.notifications(user_id,title,message,type,data)
    values(v_owner,'Envio concluído','A entrega externa foi confirmada pelo código do destinatário.','delivery_completed',jsonb_build_object('deliveryRequestId',p_request_id)); end if;
  return true;
end; $$;

create or replace function public.ce_cancel_delivery_request(p_request_id uuid,p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_request public.delivery_requests%rowtype;
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  select * into v_request from public.delivery_requests where id=p_request_id for update;
  if not found or not (public.owns_company(v_request.company_id) or public.is_admin()) then raise exception 'Solicitação não encontrada'; end if;
  if v_request.status in ('picked_up','in_transit','delivered','cancelled') then raise exception 'Esta entrega não pode mais ser cancelada'; end if;
  update public.delivery_requests set status='cancelled',cancellation_reason=left(nullif(trim(p_reason),''),500),updated_at=now() where id=p_request_id;
  if v_request.courier_id is not null then update public.couriers set availability_status='online',updated_at=now() where id=v_request.courier_id; end if;
  return true;
end; $$;

revoke all on function public.ce_available_delivery_requests() from public,anon;
revoke all on function public.ce_accept_delivery_request(uuid) from public,anon;
revoke all on function public.ce_confirm_delivery_request_pickup(uuid,text) from public,anon;
revoke all on function public.ce_confirm_delivery_request_delivery(uuid,text) from public,anon;
revoke all on function public.ce_cancel_delivery_request(uuid,text) from public,anon;
grant execute on function public.ce_available_delivery_requests() to authenticated;
grant execute on function public.ce_accept_delivery_request(uuid) to authenticated;
grant execute on function public.ce_confirm_delivery_request_pickup(uuid,text) to authenticated;
grant execute on function public.ce_confirm_delivery_request_delivery(uuid,text) to authenticated;
grant execute on function public.ce_cancel_delivery_request(uuid,text) to authenticated;

create or replace function public.ce_company_delivery_requests()
returns table(id uuid,status text,recipient_name text,product_description text,quantity integer,
  quoted_fee numeric,route_distance_km numeric,created_at timestamptz,courier_name text,
  courier_phone text,courier_vehicle text)
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Não autenticado'; end if;
  return query select r.id,r.status,r.recipient_name,r.product_description,r.quantity,r.quoted_fee,
    r.route_distance_km,r.created_at,coalesce(c.nome,u.name),coalesce(c.telefone,u.phone),
    concat_ws(' · ',coalesce(c.vehicle_type,c.veiculo_tipo),c.vehicle_model,c.vehicle_color,c.placa)
  from public.delivery_requests r
  join public.companies company on company.id=r.company_id and company.owner_id=auth.uid()
  left join public.couriers c on c.id=r.courier_id
  left join public.users u on u.id=c.user_id
  order by r.created_at desc limit 50;
end; $$;
revoke all on function public.ce_company_delivery_requests() from public,anon;
grant execute on function public.ce_company_delivery_requests() to authenticated;

