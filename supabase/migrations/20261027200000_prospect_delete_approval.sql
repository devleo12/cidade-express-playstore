-- Exclusion approvals, privileges and immutable audit log.
create table if not exists public.whatsapp_prospect_delete_requests (
 id uuid primary key default gen_random_uuid(),
 list_id uuid not null references public.whatsapp_prospect_lists(id) on delete cascade,
 requester_id uuid not null default auth.uid() references auth.users(id),
 reason text not null check(length(trim(reason)) between 1 and 500),
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 reviewed_by uuid references auth.users(id), reviewed_at timestamptz,
 created_at timestamptz not null default now()
);
create unique index if not exists ce_prospect_delete_one_pending on public.whatsapp_prospect_delete_requests(list_id) where status='pending';
create table if not exists private.whatsapp_prospect_delete_audit (
 id bigint generated always as identity primary key,
 list_id uuid not null, list_name text not null, row_count integer not null,
 deleted_by uuid not null, request_id uuid, deleted_at timestamptz not null default now()
);
alter table public.whatsapp_prospect_delete_requests enable row level security;
revoke all on public.whatsapp_prospect_delete_requests from anon, authenticated;
grant select,insert on public.whatsapp_prospect_delete_requests to authenticated;
create policy ce_prospect_delete_requests_read on public.whatsapp_prospect_delete_requests
 for select to authenticated using (requester_id=(select auth.uid()) or (select public.is_principal_admin()));
create policy ce_prospect_delete_requests_create on public.whatsapp_prospect_delete_requests
 for insert to authenticated with check (requester_id=(select auth.uid()) and status='pending' and reviewed_by is null and reviewed_at is null and (select public.staff_has_permission('whatsapp.manage')));

create or replace function public.ce_delete_prospect_list(p_list_id uuid)
 returns void language plpgsql security definer set search_path='' as $$
declare v_list public.whatsapp_prospect_lists%rowtype;
begin
 if auth.uid() is null or not public.is_principal_admin() then raise exception 'Somente administrador principal' using errcode='42501'; end if;
 select * into v_list from public.whatsapp_prospect_lists where id=p_list_id for update;
 if not found then raise exception 'Lista não encontrada'; end if;
 insert into private.whatsapp_prospect_delete_audit(list_id,list_name,row_count,deleted_by)
 values(v_list.id,v_list.name,v_list.row_count,auth.uid());
 delete from public.whatsapp_prospect_lists where id=p_list_id;
end;$$;
revoke all on function public.ce_delete_prospect_list(uuid) from public,anon;
grant execute on function public.ce_delete_prospect_list(uuid) to authenticated;

create or replace function public.ce_decide_prospect_delete_request(p_request_id uuid,p_approve boolean)
 returns void language plpgsql security definer set search_path='' as $$
declare v_request public.whatsapp_prospect_delete_requests%rowtype;
 v_list public.whatsapp_prospect_lists%rowtype;
begin
 if auth.uid() is null or not public.is_principal_admin() then raise exception 'Somente administrador principal' using errcode='42501'; end if;
 select * into v_request from public.whatsapp_prospect_delete_requests where id=p_request_id and status='pending' for update;
 if not found then raise exception 'Solicitação pendente não encontrada'; end if;
 if p_approve then
   select * into v_list from public.whatsapp_prospect_lists where id=v_request.list_id for update;
   if not found then raise exception 'Lista não encontrada'; end if;
   insert into private.whatsapp_prospect_delete_audit(list_id,list_name,row_count,deleted_by,request_id)
    values(v_list.id,v_list.name,v_list.row_count,auth.uid(),v_request.id);
   -- The approval request is cascade-deleted with the list; immutable audit lives in private schema.
   delete from public.whatsapp_prospect_lists where id=v_list.id;
 else
   update public.whatsapp_prospect_delete_requests set status='rejected', reviewed_by=auth.uid(),reviewed_at=now() where id=p_request_id;
 end if;
end;$$;
revoke all on function public.ce_decide_prospect_delete_request(uuid,boolean) from public,anon;
grant execute on function public.ce_decide_prospect_delete_request(uuid,boolean) to authenticated;
