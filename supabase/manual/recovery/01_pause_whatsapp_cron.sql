-- Execute imediatamente após o banco responder. É reversível: o n8n assumirá
-- o agendamento depois. Evita nova varredura enquanto o banco se recupera.
select cron.unschedule(jobid)
from cron.job
where jobname = 'cidade-express-whatsapp-automations';

