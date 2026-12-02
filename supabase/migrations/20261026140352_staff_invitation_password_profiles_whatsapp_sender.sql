-- Explicit first-password state for invited accounts. Supabase invitations may
-- create an internal password hash even when the recipient never chose a password,
-- so auth.users.encrypted_password must not be used as the UX signal.
alter table public.access_invitations
  add column if not exists password_setup_required boolean not null default false,
  add column if not exists password_setup_completed_at timestamptz;

alter table public.access_invitations
  drop constraint if exists access_invitations_password_setup_check;
alter table public.access_invitations
  add constraint access_invitations_password_setup_check check (
    password_setup_completed_at is null or password_setup_required
  );

create or replace function public.ce_invitation_details(p_invite uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v public.access_invitations; terms jsonb;begin
 if not private.ce_live_actor() then raise exception 'Sessão inválida' using errcode='42501';end if;
 select * into v from public.access_invitations where id=p_invite and email=public.ce_my_verified_email();
 if not found then raise exception 'Convite destinado a outra conta ou indisponível' using errcode='42501';end if;
 if v.scope='merchant' then
  select jsonb_build_object('business_name',p.business_name,'negotiated_price',p.negotiated_price,
    'promotion_price',p.promotion_price,'promotion_until',p.promotion_until,'plan_name',m.name)
  into terms from public.merchant_prospects p left join public.merchant_plans m on m.id=p.plan_id
  where p.id=v.prospect_id;
 end if;
 return jsonb_build_object(
  'id',v.id,'scope',v.scope,'full_name',v.full_name,'email',v.email,
  'permissions',v.permissions,'expires_at',v.expires_at,'accepted_at',v.accepted_at,
  'revoked_at',v.revoked_at,
  'needs_password',v.password_setup_required and v.password_setup_completed_at is null,
  'terms',terms
 );
end $$;

create or replace function public.ce_accept_invitation(p_invite uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v public.access_invitations; p public.merchant_prospects;v_company uuid;begin
 if not private.ce_live_actor() then raise exception 'Entre com uma conta confirmada' using errcode='42501';end if;
 select * into v from public.access_invitations where id=p_invite for update;
 if not found or v.email<>public.ce_my_verified_email() or v.revoked_at is not null or v.expires_at<=now() then raise exception 'Convite inválido, expirado ou destinado a outra conta' using errcode='42501';end if;
 if v.password_setup_required and v.password_setup_completed_at is null then raise exception 'Defina sua senha antes de aceitar o convite';end if;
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
 return jsonb_build_object('ok',true,'scope',v.scope);
end $$;

revoke all on function public.ce_invitation_details(uuid) from public,anon;
revoke all on function public.ce_accept_invitation(uuid) from public,anon;
grant execute on function public.ce_invitation_details(uuid), public.ce_accept_invitation(uuid) to authenticated,service_role;

-- Preserve who sent an outbound message even if the account is later renamed or removed.
alter table public.whatsapp_messages add column if not exists sent_by_name text;
alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_sent_by_name_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_sent_by_name_check
  check (sent_by_name is null or length(sent_by_name) between 1 and 160);
update public.whatsapp_messages m set sent_by_name=u.name
from public.users u where m.sent_by=u.id and m.sent_by_name is null and nullif(trim(u.name),'') is not null;
