-- Prospecção Cidade Express: reivindicação transacional, exclusividade por instância e CNPJ.
-- Execute somente após a migração 20261027180000_whatsapp_prospecting_call_center.sql.
alter table public.whatsapp_prospects add column if not exists business_key text;
update public.whatsapp_prospects set business_key = coalesce(nullif(regexp_replace(coalesce(details->>'CNPJ',''), '[^0-9]', '', 'g'), ''), nullif(lower(trim(establishment)), ''), lower(trim(name))) where business_key is null;
create index if not exists ce_prospects_city_business_idx on public.whatsapp_prospects(instance_id, city, business_key) where business_key is not null;
create index if not exists ce_prospects_claim_idx on public.whatsapp_prospects(list_id, contact_status, assigned_to, id);
-- Claim only one pending record atomically. Concurrent workers skip rows already locked.
create or replace function public.ce_claim_next_prospect(p_list_id uuid)
returns setof public.whatsapp_prospects
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := auth.uid(); v_instance uuid; v_row_id bigint;
begin
 if v_user is null or not public.staff_has_permission('whatsapp.manage') then raise exception 'Sem permissão para prospecção'; end if;
 select instance_id into v_instance from public.whatsapp_prospect_lists where id=p_list_id and status='active';
 if v_instance is null then raise exception 'Lista inexistente ou arquivada'; end if;
 select p.id into v_row_id from public.whatsapp_prospects p
 where p.list_id=p_list_id and p.contact_status='pending' and p.assigned_to is null
 and not exists (select 1 from public.whatsapp_prospects duplicate
  where duplicate.instance_id=p.instance_id and duplicate.city=p.city and duplicate.business_key=p.business_key
  and duplicate.id<>p.id and (duplicate.assigned_to is not null or duplicate.contact_status not in ('pending','no_number')))
 order by p.id for update of p skip locked limit 1;
 if v_row_id is null then return; end if;
 update public.whatsapp_prospects set assigned_to=v_user, updated_by=v_user where id=v_row_id;
 return query select * from public.whatsapp_prospects where id=v_row_id;
end $$;
revoke all on function public.ce_claim_next_prospect(uuid) from public, anon;
grant execute on function public.ce_claim_next_prospect(uuid) to authenticated;
-- Prevent changing another operator's claimed record from the client API.
create or replace function public.ce_guard_prospect_assignment()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.role() = 'service_role' then return new; end if;
 if not public.staff_has_permission('whatsapp.manage') then raise exception 'Sem permissão'; end if;
 if tg_op='UPDATE' and old.assigned_to is not null and old.assigned_to is distinct from auth.uid() then
  raise exception 'Este estabelecimento está atribuído a outro funcionário';
 end if;
 if tg_op='UPDATE' and new.assigned_to is distinct from old.assigned_to and new.assigned_to is distinct from auth.uid() then
  raise exception 'Utilize a função de atribuição para assumir contatos';
 end if;
 return new;
end $$;
drop trigger if exists ce_guard_prospect_assignment_trigger on public.whatsapp_prospects;
create trigger ce_guard_prospect_assignment_trigger before update on public.whatsapp_prospects for each row execute function public.ce_guard_prospect_assignment();
