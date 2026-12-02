begin;
create schema if not exists private;

create table if not exists public.company_team_members (
 company_id uuid not null references public.companies(id) on delete cascade,
 user_id uuid not null references public.users(id) on delete cascade,
 full_name text not null, email text not null, permissions text[] not null default '{}',
 is_active boolean not null default true, created_by uuid references public.users(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(company_id,user_id),
 check(permissions <@ array['inventory.manage','orders.manage','payments.read','settings.manage']::text[])
);
create index if not exists company_team_user_idx on public.company_team_members(user_id,company_id) where is_active;
alter table public.company_team_members enable row level security;
revoke all on public.company_team_members from anon,authenticated;
grant select on public.company_team_members to authenticated;
grant all on public.company_team_members to service_role;
alter table public.staff_members add column if not exists permissions text[];
alter table public.staff_members drop constraint if exists staff_permission_allowlist;
alter table public.staff_members add constraint staff_permission_allowlist check(permissions is null or permissions <@ array['customers.read','support.manage','plans.manage','registrations.create','registrations.review','operations.view']::text[]);

create table if not exists public.merchant_plans (
 id uuid primary key default gen_random_uuid(), name text not null check(length(name) between 2 and 120),
 monthly_price numeric(12,2) not null check(monthly_price between 0 and 999999),
 is_active boolean not null default true, created_by uuid references public.users(id), created_at timestamptz not null default now()
);
create table if not exists public.merchant_contracts (
 company_id uuid primary key references public.companies(id), plan_id uuid not null references public.merchant_plans(id),
 negotiated_price numeric(12,2) not null check(negotiated_price between 0 and 999999),
 promotion_price numeric(12,2), promotion_until date,
 status text not null default 'draft' check(status in('draft','active','suspended','cancelled')),
 seller_id uuid references public.users(id), updated_at timestamptz not null default now(),
 check(promotion_price is null or (promotion_price>=0 and promotion_price<=negotiated_price and promotion_until is not null))
);
create table if not exists public.merchant_prospects (
 id uuid primary key default gen_random_uuid(), business_name text not null, owner_email text not null,
 cnpj text not null, phone text, address text, city text not null, state text not null, category text not null default 'Outro',
 plan_id uuid references public.merchant_plans(id), negotiated_price numeric(12,2), promotion_price numeric(12,2), promotion_until date,
 seller_id uuid not null references public.users(id), company_id uuid references public.companies(id), created_at timestamptz not null default now(),
 check(length(cnpj)=14),check(length(state)=2),
 check(negotiated_price is null or negotiated_price between 0 and 999999),
 check(promotion_price is null or (promotion_price>=0 and promotion_price<=negotiated_price and promotion_until is not null))
);
create index if not exists merchant_prospect_seller_idx on public.merchant_prospects(seller_id,created_at desc);
create table if not exists public.access_invitations (
 id uuid primary key default gen_random_uuid(), scope text not null check(scope in('store','platform','merchant')),
 company_id uuid references public.companies(id), prospect_id uuid references public.merchant_prospects(id),
 email text not null check(email=lower(trim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
 full_name text not null check(length(full_name) between 2 and 160), permissions text[] not null default '{}',
 created_by uuid not null references public.users(id), created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '7 days', accepted_at timestamptz, revoked_at timestamptz,
 delivery_status text not null default 'pending' check(delivery_status in('pending','sent','failed')),
 check((scope='store' and company_id is not null and prospect_id is null and permissions <@ array['inventory.manage','orders.manage','payments.read','settings.manage']::text[])
 or(scope='platform' and company_id is null and prospect_id is null and permissions <@ array['customers.read','support.manage','plans.manage','registrations.create','registrations.review','operations.view']::text[])
 or(scope='merchant' and company_id is null and prospect_id is not null and cardinality(permissions)=0))
);
create index if not exists access_invite_email_idx on public.access_invitations(email,created_at desc);
create index if not exists access_invite_creator_idx on public.access_invitations(created_by,created_at desc);
create table if not exists public.access_audit_events (
 id bigint generated always as identity primary key, actor_id uuid references public.users(id),
 action text not null, scope text not null, company_id uuid, target_id uuid, created_at timestamptz not null default now()
);
create index if not exists access_audit_actor_idx on public.access_audit_events(actor_id,created_at desc);

-- Helpers return permissions only. All privileged functions use a fixed search_path,
-- explicit identity/session checks and explicit EXECUTE grants. No user_metadata authorization.
create or replace function private.ce_live_actor() returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(
 select 1 from auth.users a join public.users u on u.id=a.id
 join auth.sessions s on s.user_id=a.id
 where a.id=auth.uid() and a.deleted_at is null and a.email_confirmed_at is not null
 and not coalesce(u.is_blocked,false) and s.id::text=auth.jwt()->>'session_id'
 and (s.not_after is null or s.not_after>now()))
$$;
create or replace function public.ce_is_principal() returns boolean language sql stable security definer set search_path='' as $$
 select private.ce_live_actor() and exists(select 1 from public.users u join auth.users a on a.id=u.id
 where u.id=auth.uid() and u.user_type='admin' and lower(a.email)='contato@idenweb.com.br')
$$;
create or replace function public.staff_has_permission(p_permission text) returns boolean language sql stable security definer set search_path='' as $$
 select private.ce_live_actor() and (public.ce_is_principal() or exists(select 1 from public.staff_members s
 where s.user_id=auth.uid() and s.is_active and p_permission=any(coalesce(s.permissions,case s.operational_role
 when 'registration_analyst' then array['registrations.review']
 when 'support_agent' then array['support.manage']
 when 'operations_agent' then array['operations.view']
 when 'operations_supervisor' then array['registrations.review','support.manage','operations.view'] else '{}'::text[] end))))
$$;
create or replace function public.ce_store_can(p_company uuid,p_permission text) returns boolean language sql stable security definer set search_path='' as $$
 select private.ce_live_actor() and exists(select 1 from public.companies c join public.users o on o.id=c.owner_id join auth.users a on a.id=o.id where c.id=p_company and not coalesce(o.is_blocked,false) and a.deleted_at is null and coalesce(c.status,'')<>'bloqueado') and (exists(select 1 from public.companies c where c.id=p_company and c.owner_id=auth.uid())
 or exists(select 1 from public.company_team_members m where m.company_id=p_company and m.user_id=auth.uid() and m.is_active and p_permission=any(m.permissions)))
$$;
create or replace function private.ce_store_owner(p_company uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.ce_live_actor() and exists(select 1 from public.companies c where c.id=p_company and c.owner_id=auth.uid())
$$;
create or replace function public.ce_my_verified_email() returns text language sql stable security definer set search_path='' as $$
 select lower(email) from auth.users where id=auth.uid() and email_confirmed_at is not null and private.ce_live_actor()
$$;

drop policy if exists ce_company_team_read on public.company_team_members;
create policy ce_company_team_read on public.company_team_members for select to authenticated
 using(user_id=(select auth.uid()) or public.ce_store_can(company_id,'team.owner_only'));
-- The team.owner_only pseudo-permission is never assignable, so only owners see the roster.

do $$declare t text;begin foreach t in array array['merchant_plans','merchant_contracts','merchant_prospects','access_invitations','access_audit_events'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from anon,authenticated',t);
 execute format('grant select on public.%I to authenticated',t);
 execute format('grant all on public.%I to service_role',t);
 end loop;end $$;
drop policy if exists ce_plans_read on public.merchant_plans;
create policy ce_plans_read on public.merchant_plans for select to authenticated using(public.staff_has_permission('plans.manage') or public.staff_has_permission('registrations.create'));
drop policy if exists ce_contract_read on public.merchant_contracts;
create policy ce_contract_read on public.merchant_contracts for select to authenticated using(public.staff_has_permission('plans.manage') or public.ce_store_can(company_id,'payments.read'));
drop policy if exists ce_prospect_read on public.merchant_prospects;
create policy ce_prospect_read on public.merchant_prospects for select to authenticated using(public.ce_is_principal() or(seller_id=(select auth.uid()) and public.staff_has_permission('registrations.create')));
drop policy if exists ce_invitation_read on public.access_invitations;
create policy ce_invitation_read on public.access_invitations for select to authenticated using(private.ce_live_actor() and
 (email=public.ce_my_verified_email() or public.ce_is_principal() or (scope='store' and public.ce_store_can(company_id,'team.owner_only')) or(created_by=(select auth.uid()) and scope='merchant' and public.staff_has_permission('registrations.create'))));
drop policy if exists ce_audit_read on public.access_audit_events;
create policy ce_audit_read on public.access_audit_events for select to authenticated using(public.ce_is_principal());
revoke insert,update,delete,truncate,references,trigger on public.staff_members from authenticated;
 drop policy if exists ce_staff_principal_read on public.staff_members;
 create policy ce_staff_principal_read on public.staff_members for select to authenticated using(public.ce_is_principal());

create or replace function public.ce_access_context() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare stores jsonb; perms text[];begin
 if not private.ce_live_actor() then raise exception 'Sessão inválida' using errcode='42501';end if;
 select coalesce(jsonb_agg(x),'[]') into stores from (
 select c.id,c.name,true as owner,array['inventory.manage','orders.manage','payments.read','settings.manage']::text[] as permissions from public.companies c where c.owner_id=auth.uid()
 union all select c.id,c.name,false,m.permissions from public.company_team_members m join public.companies c on c.id=m.company_id where m.user_id=auth.uid() and m.is_active and c.owner_id<>auth.uid()) x;
 select coalesce(array_agg(p),'{}') into perms from unnest(array['customers.read','support.manage','plans.manage','registrations.create','registrations.review','operations.view']) p where public.staff_has_permission(p);
 return jsonb_build_object('stores',stores,'platformPermissions',perms,'principal',public.ce_is_principal());end $$;

create or replace function public.ce_create_invitation(p_scope text,p_company uuid,p_email text,p_name text,p_permissions text[]) returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;begin
 if not private.ce_live_actor() or not ((p_scope='store' and private.ce_store_owner(p_company)) or(p_scope='platform' and public.ce_is_principal())) then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_scope='platform' and p_company is not null then raise exception 'Escopo inválido';end if;
 if cardinality(p_permissions)=0 or p_permissions is null then raise exception 'Selecione ao menos uma permissão';end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
 if (select count(*) from public.access_invitations where created_by=auth.uid() and created_at>now()-interval '1 hour')>=20 then raise exception 'Limite de convites por hora atingido';end if;
 update public.access_invitations set revoked_at=now() where scope=p_scope and company_id is not distinct from p_company and email=lower(trim(p_email)) and accepted_at is null and revoked_at is null;
 insert into public.access_invitations(scope,company_id,email,full_name,permissions,created_by) values(p_scope,p_company,lower(trim(p_email)),trim(p_name),p_permissions,auth.uid()) returning id into v_id;
 insert into public.access_audit_events(actor_id,action,scope,company_id,target_id) values(auth.uid(),'invitation.created',p_scope,p_company,v_id);
 return v_id;end $$;

create or replace function public.ce_revoke_invitation(p_invite uuid) returns void language plpgsql security definer set search_path='' as $$
declare v public.access_invitations;begin
 select * into v from public.access_invitations where id=p_invite for update;
 if not found or not private.ce_live_actor() or not(public.ce_is_principal() or(v.scope='store' and private.ce_store_owner(v.company_id)) or(v.scope='merchant' and v.created_by=auth.uid() and public.staff_has_permission('registrations.create'))) then raise exception 'Acesso negado' using errcode='42501';end if;
 if v.accepted_at is not null then raise exception 'Convite já aceito; suspenda o membro';end if;
 update public.access_invitations set revoked_at=now() where id=p_invite;
 insert into public.access_audit_events(actor_id,action,scope,company_id,target_id) values(auth.uid(),'invitation.revoked',v.scope,v.company_id,p_invite);end $$;

create or replace function public.ce_set_member(p_scope text,p_company uuid,p_user uuid,p_active boolean,p_permissions text[]) returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.ce_live_actor() or not ((p_scope='store' and private.ce_store_owner(p_company)) or(p_scope='platform' and public.ce_is_principal())) then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_permissions is null or p_active is null then raise exception 'Permissões e situação obrigatórias';end if;
 if p_user=auth.uid() then raise exception 'Não altere seu próprio acesso';end if;
 if p_scope='store' then
 update public.company_team_members set is_active=p_active,permissions=p_permissions,updated_at=now() where company_id=p_company and user_id=p_user;
 else
 if exists(select 1 from public.users where id=p_user and user_type='admin') then raise exception 'Administrador protegido';end if;
 update public.staff_members set is_active=p_active,permissions=p_permissions,updated_at=now() where user_id=p_user;
 end if;
 if not found then raise exception 'Membro não encontrado';end if;
 if not p_active then
 update public.access_invitations set revoked_at=now() where accepted_at is null and revoked_at is null and ((email=(select lower(email) from auth.users where id=p_user) and scope=p_scope and company_id is not distinct from p_company) or(p_scope='platform' and created_by=p_user and scope='merchant'));
 end if;
 insert into public.access_audit_events(actor_id,action,scope,company_id,target_id) values(auth.uid(),'member.updated',p_scope,p_company,p_user);end $$;

create or replace function public.ce_create_prospect(p_data jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_inv uuid;v_price numeric;begin
 if not public.staff_has_permission('registrations.create') then raise exception 'Acesso negado' using errcode='42501';end if;
 if length(trim(p_data->>'business_name')) not between 2 and 160 or length(trim(p_data->>'city')) not between 2 and 120 or length(p_data->>'cnpj')<>14 then raise exception 'Dados cadastrais inválidos';end if;
 if (p_data->>'plan_id') is not null and not exists(select 1 from public.merchant_plans where id=(p_data->>'plan_id')::uuid and is_active) then raise exception 'Plano indisponível';end if;
 if p_data->>'plan_id' is not null and p_data->>'negotiated_price' is null then raise exception 'Informe a mensalidade negociada';end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
 if (select count(*) from public.access_invitations where created_by=auth.uid() and created_at>now()-interval '1 hour')>=20 then raise exception 'Limite de convites por hora atingido';end if;
 insert into public.merchant_prospects(business_name,owner_email,cnpj,phone,address,city,state,category,plan_id,negotiated_price,promotion_price,promotion_until,seller_id)
 values(trim(p_data->>'business_name'),lower(trim(p_data->>'email')),p_data->>'cnpj',left(p_data->>'phone',30),left(p_data->>'address',300),trim(p_data->>'city'),upper(p_data->>'state'),coalesce(nullif(p_data->>'category',''),'Outro'),nullif(p_data->>'plan_id','')::uuid,nullif(p_data->>'negotiated_price','')::numeric,nullif(p_data->>'promotion_price','')::numeric,nullif(p_data->>'promotion_until','')::date,auth.uid()) returning id into v_id;
 insert into public.access_invitations(scope,prospect_id,email,full_name,created_by) values('merchant',v_id,lower(trim(p_data->>'email')),trim(p_data->>'owner_name'),auth.uid()) returning id into v_inv;
 insert into public.access_audit_events(actor_id,action,scope,target_id) values(auth.uid(),'merchant.registered','merchant',v_id);
 return v_inv;end $$;

-- Only the intended, verified recipient can prepare acceptance. Hashes never leave Auth.
create or replace function public.ce_invitation_details(p_invite uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v public.access_invitations; needs_password boolean; terms jsonb;begin
 if not private.ce_live_actor() then raise exception 'Sessão inválida' using errcode='42501';end if;
 select * into v from public.access_invitations where id=p_invite and email=public.ce_my_verified_email();
 if not found then raise exception 'Convite destinado a outra conta ou indisponível' using errcode='42501';end if;
 select coalesce(encrypted_password,'')='' into needs_password from auth.users where id=auth.uid();
 if v.scope='merchant' then select jsonb_build_object('business_name',p.business_name,'negotiated_price',p.negotiated_price,'promotion_price',p.promotion_price,'promotion_until',p.promotion_until,'plan_name',m.name) into terms from public.merchant_prospects p left join public.merchant_plans m on m.id=p.plan_id where p.id=v.prospect_id;end if;
 return jsonb_build_object('id',v.id,'scope',v.scope,'full_name',v.full_name,'email',v.email,'permissions',v.permissions,'expires_at',v.expires_at,'accepted_at',v.accepted_at,'revoked_at',v.revoked_at,'needs_password',needs_password,'terms',terms);end $$;

create or replace function public.ce_accept_invitation(p_invite uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.access_invitations; p public.merchant_prospects;v_company uuid;begin
 if not private.ce_live_actor() then raise exception 'Entre com uma conta confirmada' using errcode='42501';end if;
 select * into v from public.access_invitations where id=p_invite for update;
 if not found or v.email<>public.ce_my_verified_email() or v.revoked_at is not null or v.expires_at<=now() then raise exception 'Convite inválido, expirado ou destinado a outra conta' using errcode='42501';end if;
 if not exists(select 1 from auth.users where id=auth.uid() and coalesce(encrypted_password,'')<>'') then raise exception 'Defina sua senha antes de aceitar o convite';end if;
 if v.accepted_at is not null then return jsonb_build_object('ok',true,'scope',v.scope);end if;
 if (v.scope='store' and not exists(select 1 from public.companies c join public.users o on o.id=c.owner_id join auth.users a on a.id=o.id where c.id=v.company_id and c.owner_id=v.created_by and not coalesce(o.is_blocked,false) and a.deleted_at is null)) or (v.scope='platform' and not exists(select 1 from public.users u join auth.users a on a.id=u.id where u.id=v.created_by and u.user_type='admin' and lower(a.email)='contato@idenweb.com.br' and not coalesce(u.is_blocked,false) and a.deleted_at is null)) or (v.scope='merchant' and not exists(select 1 from public.staff_members m join public.users u on u.id=m.user_id join auth.users a on a.id=u.id where m.user_id=v.created_by and m.is_active and 'registrations.create'=any(m.permissions) and not coalesce(u.is_blocked,false) and a.deleted_at is null) and not exists(select 1 from public.users u join auth.users a on a.id=u.id where u.id=v.created_by and u.user_type='admin' and lower(a.email)='contato@idenweb.com.br' and not coalesce(u.is_blocked,false))) then raise exception 'Responsável pelo convite sem autorização';end if;
 if v.scope='store' then
 if exists(select 1 from public.companies where id=v.company_id and owner_id=auth.uid()) then raise exception 'O proprietário já possui acesso';end if;
 insert into public.company_team_members(company_id,user_id,full_name,email,permissions,created_by) values(v.company_id,auth.uid(),v.full_name,v.email,v.permissions,v.created_by)
 on conflict(company_id,user_id) do update set permissions=excluded.permissions,is_active=true,updated_at=now();
 elsif v.scope='platform' then
 if exists(select 1 from public.users where id=auth.uid() and user_type='admin') then raise exception 'Administrador protegido';end if;
 insert into public.staff_members(user_id,email,full_name,operational_role,is_active,permissions,created_by) values(auth.uid(),v.email,v.full_name,'operations_agent',true,v.permissions,v.created_by)
 on conflict(user_id) do update set permissions=excluded.permissions,is_active=true,updated_at=now();
 update public.users set user_type='staff' where id=auth.uid() and user_type='client';
 else
 select * into p from public.merchant_prospects where id=v.prospect_id for update;
 if exists(select 1 from public.companies where owner_id=auth.uid()) or not exists(select 1 from public.users where id=auth.uid() and user_type in('client','company')) then raise exception 'Use uma conta de proprietário sem outra loja vinculada';end if;
 insert into public.companies(owner_id,name,cnpj,phone,email,address,city,state,category,status,is_open)
 values(auth.uid(),p.business_name,p.cnpj,p.phone,v.email,p.address,p.city,p.state,p.category,'pendente',false) returning id into v_company;
 update public.users set user_type='company' where id=auth.uid();
 update public.merchant_prospects set company_id=v_company where id=p.id;
 if p.plan_id is not null then
 insert into public.merchant_contracts(company_id,plan_id,negotiated_price,promotion_price,promotion_until,seller_id)
 values(v_company,p.plan_id,p.negotiated_price,p.promotion_price,p.promotion_until,p.seller_id);
 end if;
 end if;
 update public.access_invitations set accepted_at=now() where id=v.id;
 insert into public.access_audit_events(actor_id,action,scope,company_id,target_id) values(auth.uid(),'invitation.accepted',v.scope,coalesce(v.company_id,v_company),v.id);
 return jsonb_build_object('ok',true,'scope',v.scope);end $$;

create or replace function public.ce_workspace_data(p_scope text,p_section text,p_company uuid default null,p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;perm text;begin
 if p_scope is null or p_scope not in('store','platform') then raise exception 'Escopo inválido';end if;
 if p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'Página inválida';end if;
 if p_scope='store' then
 perm:=case p_section when 'products' then 'inventory.manage' when 'orders' then 'orders.manage' when 'payments' then 'payments.read' when 'settings' then 'settings.manage' else null end;
 if perm is null or not public.ce_store_can(p_company,perm) then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_section='products' then select coalesce(jsonb_agg(x),'[]') into result from(select id,name,stock,is_available,price from public.products where company_id=p_company order by id limit 50 offset p_offset)x;
 elsif p_section='orders' then select coalesce(jsonb_agg(x),'[]') into result from(select id,status,total_price,created_at,delivery_address,fulfillment_type from public.orders where company_id=p_company order by created_at desc,id limit 50 offset p_offset)x;
 elsif p_section='payments' then select coalesce(jsonb_agg(x),'[]') into result from(select id,status,payment_status,total_price,created_at from public.orders where company_id=p_company order by created_at desc,id limit 50 offset p_offset)x;
 else select to_jsonb(x) into result from(select id,name,description,phone from public.companies where id=p_company)x;end if;
 else
 perm:=case p_section when 'customers' then 'customers.read' when 'support' then 'support.manage' when 'plans' then 'plans.manage' when 'contracts' then 'plans.manage' when 'finance-customers' then 'plans.manage' when 'prospects' then 'registrations.create' when 'operations' then 'operations.view' else null end;
 if perm is null or not public.staff_has_permission(perm) then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_section='operations' then select jsonb_build_object('stores',(select count(*) from public.companies),'orders',(select count(*) from public.orders),'preparing',(select count(*) from public.orders where status='preparing'),'ready',(select count(*) from public.orders where status='ready')) into result;
 elsif p_section='finance-customers' then select coalesce(jsonb_agg(x),'[]') into result from(select id,name from public.companies order by name,id limit 50 offset p_offset)x;
 elsif p_section='customers' then select coalesce(jsonb_agg(x),'[]') into result from(select id,name,city,state,status,email,phone from public.companies order by created_at desc,id limit 50 offset p_offset)x;
 elsif p_section='support' then select coalesce(jsonb_agg(x),'[]') into result from(select t.id,t.subject,t.message,t.status,t.created_at,t.user_id,u.user_type as origin from public.support_tickets t left join public.users u on u.id=t.user_id order by t.created_at desc,t.id limit 50 offset p_offset)x;
 elsif p_section='plans' then select coalesce(jsonb_agg(x),'[]') into result from(select id,name,monthly_price,is_active from public.merchant_plans order by created_at desc,id limit 50 offset p_offset)x;
 elsif p_section='contracts' then select coalesce(jsonb_agg(x),'[]') into result from(select k.company_id,c.name as company_name,k.plan_id,k.negotiated_price,k.promotion_price,k.promotion_until,k.status from public.merchant_contracts k join public.companies c on c.id=k.company_id order by k.updated_at desc,k.company_id limit 50 offset p_offset)x;
 else select coalesce(jsonb_agg(x),'[]') into result from(select p.id,p.business_name,p.owner_email,p.city,p.company_id,p.created_at,i.id as invite_id,i.delivery_status,i.accepted_at,i.revoked_at,i.expires_at from public.merchant_prospects p left join lateral(select * from public.access_invitations where prospect_id=p.id order by created_at desc,id desc limit 1)i on true where p.seller_id=auth.uid() or public.ce_is_principal() order by p.created_at desc,p.id limit 50 offset p_offset)x;end if;
 end if;return result;end $$;

create or replace function public.ce_workspace_action(p_scope text,p_action text,p_company uuid,p_target uuid,p_data jsonb) returns void language plpgsql security definer set search_path='' as $$
declare v_old text; v_price numeric; v_fulfillment text;begin
 if p_scope is null or p_scope not in('store','platform') or p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Solicitação inválida';end if;
 if p_scope='store' then
 if p_action='stock' and public.ce_store_can(p_company,'inventory.manage') then
 if p_data->>'stock' is null or p_data->>'is_available' is null or (p_data->>'stock')::integer not between 0 and 10000000 then raise exception 'Estoque inválido';end if;
 update public.products set stock=(p_data->>'stock')::integer,is_available=(p_data->>'is_available')::boolean where id=p_target and company_id=p_company;
 elsif p_action='order' and public.ce_store_can(p_company,'orders.manage') then
 select status,fulfillment_type into v_old,v_fulfillment from public.orders where id=p_target and company_id=p_company for update;
 if v_old is null or p_data->>'expected_status' is null or p_data->>'status' is null or v_old<>p_data->>'expected_status' or not((v_old='paid' and p_data->>'status'='accepted_by_store') or(v_old='accepted_by_store' and p_data->>'status'='preparing') or(v_old='preparing' and p_data->>'status'='ready' and v_fulfillment='delivery') or(v_old='ready' and p_data->>'status'='waiting_courier' and v_fulfillment='delivery')) then raise exception 'Transição de pedido não permitida';end if;
 update public.orders set status=p_data->>'status',updated_at=now() where id=p_target and company_id=p_company;
 elsif p_action='settings' and public.ce_store_can(p_company,'settings.manage') then
 if coalesce(length(trim(p_data->>'name')),0) not between 2 and 160 then raise exception 'Nome inválido';end if;
 update public.companies set name=trim(p_data->>'name'),description=left(p_data->>'description',2000),phone=left(p_data->>'phone',30) where id=p_company;
 else raise exception 'Acesso negado' using errcode='42501';end if;
 if not found then raise exception 'Registro não encontrado';end if;
 else
 if p_action='plan' and public.staff_has_permission('plans.manage') then
 insert into public.merchant_plans(id,name,monthly_price,is_active,created_by) values(coalesce(p_target,gen_random_uuid()),trim(p_data->>'name'),(p_data->>'monthly_price')::numeric,coalesce((p_data->>'is_active')::boolean,true),auth.uid())
 on conflict(id) do update set name=excluded.name,monthly_price=excluded.monthly_price,is_active=excluded.is_active;
 elsif p_action='contract' and public.staff_has_permission('plans.manage') then
 if not exists(select 1 from public.merchant_plans where id=(p_data->>'plan_id')::uuid and is_active) then raise exception 'Plano indisponível';end if;
 insert into public.merchant_contracts(company_id,plan_id,negotiated_price,promotion_price,promotion_until,status,seller_id) values(p_company,(p_data->>'plan_id')::uuid,(p_data->>'negotiated_price')::numeric,nullif(p_data->>'promotion_price','')::numeric,nullif(p_data->>'promotion_until','')::date,p_data->>'status',auth.uid())
 on conflict(company_id) do update set plan_id=excluded.plan_id,negotiated_price=excluded.negotiated_price,promotion_price=excluded.promotion_price,promotion_until=excluded.promotion_until,status=excluded.status,updated_at=now();
 elsif p_action='support' and public.staff_has_permission('support.manage') then
 if p_data->>'status' is null or p_data->>'status' not in('open','in_progress','resolved','closed') then raise exception 'Status inválido';end if;
 perform 1 from public.support_tickets where id=p_target for update;
 if not found then raise exception 'Chamado não encontrado';end if;
 if length(trim(coalesce(p_data->>'reply','')))>0 then
 if length(p_data->>'reply')>5000 then raise exception 'Mensagem muito longa';end if;
 insert into public.support_ticket_messages(ticket_id,sender_id,sender_name,text) select p_target,auth.uid(),name,trim(p_data->>'reply') from public.users where id=auth.uid();end if;
 update public.support_tickets set status=p_data->>'status',updated_at=now() where id=p_target;
 else raise exception 'Acesso negado' using errcode='42501';end if;
 end if;
 insert into public.access_audit_events(actor_id,action,scope,company_id,target_id) values(auth.uid(),p_action,p_scope,p_company,p_target);end $$;

create or replace function public.ce_reissue_merchant_invitation(p_invite uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare v public.access_invitations; new_id uuid;begin
 select * into v from public.access_invitations where id=p_invite for update;
 if not found or v.scope<>'merchant' or not private.ce_live_actor() or not (public.ce_is_principal() or(v.created_by=auth.uid() and public.staff_has_permission('registrations.create'))) then raise exception 'Acesso negado' using errcode='42501';end if;
 if v.accepted_at is not null or v.revoked_at is not null or exists(select 1 from public.merchant_prospects where id=v.prospect_id and company_id is not null) then raise exception 'Convite indisponível';end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
 if (select count(*) from public.access_invitations where created_by=auth.uid() and created_at>now()-interval '1 hour')>=20 then raise exception 'Limite de convites por hora atingido';end if;
 update public.access_invitations set revoked_at=now() where id=v.id;
 insert into public.access_invitations(scope,prospect_id,email,full_name,created_by) values('merchant',v.prospect_id,v.email,v.full_name,auth.uid()) returning id into new_id;
 insert into public.access_audit_events(actor_id,action,scope,target_id) values(auth.uid(),'invitation.resent','merchant',new_id);return new_id;end $$;

-- Only the mail-sending Edge Function may look up an email or mark delivery.
create or replace function public.ce_lookup_invitee(p_email text) returns uuid language sql security definer set search_path='' as $$select id from auth.users where lower(email)=lower(trim(p_email)) and deleted_at is null limit 1$$;

-- One-time, two-minute deletion proof bound to the original session. No passwords stored.
create table if not exists private.account_deletion_proofs(id uuid primary key default gen_random_uuid(),user_id uuid not null,session_id uuid not null,expires_at timestamptz not null default now()+interval '2 minutes');
revoke all on private.account_deletion_proofs from public,anon,authenticated;
create or replace function public.ce_issue_deletion_proof(p_user uuid,p_session uuid) returns uuid language plpgsql security definer set search_path='' as $$declare v uuid;begin
 if not exists(select 1 from auth.sessions where id=p_session and user_id=p_user) then raise exception 'Sessão inválida';end if;
 delete from private.account_deletion_proofs where user_id=p_user or expires_at<now();
 insert into private.account_deletion_proofs(user_id,session_id) values(p_user,p_session) returning id into v;return v;end $$;
create or replace function public.ce_consume_deletion_proof(p_proof uuid) returns boolean language plpgsql security definer set search_path='' as $$declare v uuid;begin
 if not private.ce_live_actor() then return false;end if;
 delete from private.account_deletion_proofs where id=p_proof and user_id=auth.uid() and session_id::text=auth.jwt()->>'session_id' and expires_at>now() returning id into v;return v is not null;end $$;

-- Narrow grants; none of these functions are executable by anonymous visitors.
do $$declare r record;begin for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like 'ce_%' or p.proname='staff_has_permission') loop
 execute format('revoke all on function %s from public,anon,authenticated',r.sig);
 if r.sig::text like '%ce_lookup_invitee%' or r.sig::text like '%ce_issue_deletion_proof%' then execute format('grant execute on function %s to service_role',r.sig);
 else execute format('grant execute on function %s to authenticated,service_role',r.sig);end if;
 end loop;
 for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname like 'ce_%' loop execute format('revoke all on function %s from public,anon,authenticated',r.sig);end loop;end $$;
-- Policies call this non-exposed helper; it returns only whether this session is valid.
grant usage on schema private to authenticated;
grant execute on function private.ce_live_actor() to authenticated;
commit;
