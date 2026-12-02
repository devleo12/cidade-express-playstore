-- Execute SOMENTE depois de o workflow do n8n estar ativo e validado.
do $$
declare
  target_job bigint;
begin
  for target_job in
    select jobid from cron.job where jobname = 'cidade-express-whatsapp-automations'
  loop
    perform cron.unschedule(target_job);
  end loop;
end;
$$;

