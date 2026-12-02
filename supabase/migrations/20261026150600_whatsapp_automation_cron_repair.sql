-- Repair the pg_net schema reference and explicitly hide CRM governance tables from anon.
revoke all on public.whatsapp_admin_requests,public.whatsapp_audit_logs,public.whatsapp_documents from anon;

create or replace function public.ce_whatsapp_automation_tick()
returns void language plpgsql security definer set search_path='' as $$
begin
  insert into public.notifications(user_id,title,message,type,data)
  select coalesce(c.assigned_to,u.id),'Retorno de WhatsApp agendado',coalesce(c.display_name,c.remote_jid),'whatsapp_follow_up',jsonb_build_object('conversation_id',c.id)
  from public.whatsapp_conversations c
  left join lateral (select id from public.users where user_type='admin' order by created_at limit 1) u on true
  where c.follow_up_at<=now() and c.follow_up_notified_at is null and c.deleted_at is null and c.crm_stage not in ('won','closed');
  update public.whatsapp_conversations set follow_up_notified_at=now()
  where follow_up_at<=now() and follow_up_notified_at is null and deleted_at is null and crm_stage not in ('won','closed');

  insert into public.whatsapp_automation_jobs(instance_id,conversation_id,job_type,scheduled_for)
  select c.instance_id,c.id,case i.unanswered_action when 'close' then 'unanswered_close' when 'ai_follow_up' then 'ai_follow_up' else 'unanswered_notify' end,now()
  from public.whatsapp_conversations c join public.whatsapp_instances i on i.id=c.instance_id
  where i.unanswered_enabled and c.deleted_at is null and c.crm_stage not in ('won','closed')
    and c.last_customer_message_at is not null
    and (c.last_staff_reply_at is null or c.last_staff_reply_at<c.last_customer_message_at)
    and c.last_customer_message_at<=now()-make_interval(mins=>i.unanswered_minutes)
    and (c.unanswered_handled_at is null or c.unanswered_handled_at<c.last_customer_message_at)
  on conflict do nothing;

  insert into public.whatsapp_automation_jobs(instance_id,conversation_id,job_type,scheduled_for)
  select c.instance_id,c.id,'ai_remarketing',now()
  from public.whatsapp_conversations c
  join public.whatsapp_instances i on i.id=c.instance_id
  join public.whatsapp_contacts ct on ct.id=c.contact_id
  where i.ai_enabled and i.ai_remarketing_enabled and c.deleted_at is null
    and c.crm_stage in ('won','closed') and ct.marketing_opt_in and ct.marketing_opt_out_at is null and ct.blocked_at is null
    and c.last_message_at<=now()-make_interval(days=>i.remarketing_after_days)
    and (ct.last_remarketing_at is null or ct.last_remarketing_at<=now()-make_interval(days=>i.remarketing_after_days))
  on conflict do nothing;

  perform net.http_post(
    url:='https://emfaildhgfmjqvznktmy.supabase.co/functions/v1/whatsapp-automations',
    headers:=jsonb_build_object('Content-Type','application/json','x-automation-secret',(select secret from private.whatsapp_automation_secret where singleton)),
    body:='{}'::jsonb,
    timeout_milliseconds:=20000
  );
end $$;
revoke all on function public.ce_whatsapp_automation_tick() from public,anon,authenticated;
