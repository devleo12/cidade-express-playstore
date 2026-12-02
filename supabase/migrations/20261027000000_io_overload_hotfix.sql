-- Contenção de E/S: fila em RPC e retenção em lotes pequenos. Os índices
-- ficam na migration seguinte porque precisam ser criados CONCURRENTLY.

create or replace function public.ce_whatsapp_enqueue_due_jobs()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  follow_ups integer := 0;
  unanswered integer := 0;
  remarketing integer := 0;
begin
  with due as (
    update public.whatsapp_conversations c
       set follow_up_notified_at = now()
     where c.follow_up_at <= now()
       and c.follow_up_notified_at is null
       and c.deleted_at is null
       and c.crm_stage not in ('won', 'closed')
    returning c.id, c.assigned_to, c.display_name, c.remote_jid
  ), inserted as (
    insert into public.notifications(user_id, title, message, type, data)
    select coalesce(d.assigned_to, admin_user.id),
           'Retorno de WhatsApp agendado',
           coalesce(d.display_name, d.remote_jid),
           'whatsapp_follow_up',
           jsonb_build_object('conversation_id', d.id)
      from due d
      left join lateral (
        select id from public.users where user_type = 'admin' order by created_at limit 1
      ) admin_user on true
     where coalesce(d.assigned_to, admin_user.id) is not null
    returning 1
  )
  select count(*) into follow_ups from inserted;

  insert into public.whatsapp_automation_jobs(instance_id, conversation_id, job_type, scheduled_for)
  select c.instance_id,
         c.id,
         case i.unanswered_action
           when 'close' then 'unanswered_close'
           when 'ai_follow_up' then 'ai_follow_up'
           else 'unanswered_notify'
         end,
         now()
    from public.whatsapp_conversations c
    join public.whatsapp_instances i on i.id = c.instance_id
   where i.unanswered_enabled
     and c.deleted_at is null
     and c.crm_stage not in ('won', 'closed')
     and c.last_customer_message_at is not null
     and (c.last_staff_reply_at is null or c.last_staff_reply_at < c.last_customer_message_at)
     and c.last_customer_message_at <= now() - make_interval(mins => i.unanswered_minutes)
     and (c.unanswered_handled_at is null or c.unanswered_handled_at < c.last_customer_message_at)
  on conflict do nothing;
  get diagnostics unanswered = row_count;

  insert into public.whatsapp_automation_jobs(instance_id, conversation_id, job_type, scheduled_for)
  select c.instance_id, c.id, 'ai_remarketing', now()
    from public.whatsapp_conversations c
    join public.whatsapp_instances i on i.id = c.instance_id
    join public.whatsapp_contacts ct on ct.id = c.contact_id
   where i.ai_enabled
     and i.ai_remarketing_enabled
     and c.deleted_at is null
     and c.crm_stage in ('won', 'closed')
     and ct.marketing_opt_in
     and ct.marketing_opt_out_at is null
     and ct.blocked_at is null
     and c.last_message_at <= now() - make_interval(days => i.remarketing_after_days)
     and (ct.last_remarketing_at is null or ct.last_remarketing_at <= now() - make_interval(days => i.remarketing_after_days))
  on conflict do nothing;
  get diagnostics remarketing = row_count;

  return jsonb_build_object(
    'follow_ups', follow_ups,
    'unanswered', unanswered,
    'remarketing', remarketing
  );
end;
$$;

revoke all on function public.ce_whatsapp_enqueue_due_jobs() from public, anon, authenticated;
grant execute on function public.ce_whatsapp_enqueue_due_jobs() to service_role;

-- Compatibilidade para chamadas manuais; o agendamento ficará no n8n.
create or replace function public.ce_whatsapp_automation_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform net.http_post(
    url := 'https://emfaildhgfmjqvznktmy.supabase.co/functions/v1/whatsapp-automations',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-automation-secret', (select secret from private.whatsapp_automation_secret where singleton)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
end;
$$;
revoke all on function public.ce_whatsapp_automation_tick() from public, anon, authenticated;

do $$
declare
  existing_job bigint;
begin
  for existing_job in
    select jobid from cron.job where jobname = 'cidade-express-whatsapp-automations'
  loop
    perform cron.unschedule(existing_job);
  end loop;
exception when undefined_table or undefined_function then
  raise notice 'pg_cron indisponível; configure o disparo pelo n8n';
end;
$$;

create or replace function public.ce_purge_operational_history(
  p_batch_size integer default 1000,
  p_retention_days integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  batch_size integer := least(greatest(coalesce(p_batch_size, 1000), 1), 5000);
  retention_days integer := least(greatest(coalesce(p_retention_days, 30), 7), 365);
  deleted_system integer := 0;
  deleted_events integer := 0;
  deleted_audit integer := 0;
  deleted_jobs integer := 0;
begin
  if to_regclass('public.system_logs') is not null then
    execute format(
      'delete from public.system_logs where ctid in (select ctid from public.system_logs where created_at < now() - %L::interval order by created_at limit %s)',
      retention_days || ' days', batch_size
    );
    get diagnostics deleted_system = row_count;
  end if;

  if to_regclass('public.system_event_logs') is not null then
    execute format(
      'delete from public.system_event_logs where ctid in (select ctid from public.system_event_logs where created_at < now() - %L::interval order by created_at limit %s)',
      retention_days || ' days', batch_size
    );
    get diagnostics deleted_events = row_count;
  end if;

  if to_regclass('public.whatsapp_audit_logs') is not null then
    execute format(
      'delete from public.whatsapp_audit_logs where ctid in (select ctid from public.whatsapp_audit_logs where created_at < now() - interval ''90 days'' order by created_at limit %s)',
      batch_size
    );
    get diagnostics deleted_audit = row_count;
  end if;

  if to_regclass('public.whatsapp_automation_jobs') is not null then
    execute format(
      'delete from public.whatsapp_automation_jobs where ctid in (select ctid from public.whatsapp_automation_jobs where status in (''completed'',''failed'',''cancelled'') and created_at < now() - interval ''14 days'' order by created_at limit %s)',
      batch_size
    );
    get diagnostics deleted_jobs = row_count;
  end if;

  return jsonb_build_object(
    'system_logs', deleted_system,
    'system_event_logs', deleted_events,
    'whatsapp_audit_logs', deleted_audit,
    'whatsapp_automation_jobs', deleted_jobs
  );
end;
$$;

revoke all on function public.ce_purge_operational_history(integer, integer) from public, anon, authenticated;
grant execute on function public.ce_purge_operational_history(integer, integer) to service_role;

