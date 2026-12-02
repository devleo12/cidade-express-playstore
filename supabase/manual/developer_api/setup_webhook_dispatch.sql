-- Execute no SQL Editor DEPOIS de publicar developer-webhook-dispatch.
-- Substitua os dois valores PLACEHOLDER. Nunca salve este arquivo com o token real.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select vault.create_secret(
  'https://SEU-PROJECT-REF.supabase.co',
  'cidade_express_project_url',
  'URL do projeto usada pelo despachante de webhooks'
);

select vault.create_secret(
  'COLE_O_MESMO_DEVELOPER_WEBHOOK_DISPATCH_TOKEN_DAS_EDGE_SECRETS',
  'cidade_express_webhook_dispatch_token',
  'Token do worker de webhooks do Cidade Express'
);

select cron.unschedule(jobid)
from cron.job
where jobname = 'cidade-express-developer-webhooks';

select cron.schedule(
  'cidade-express-developer-webhooks',
  '* * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'cidade_express_project_url')
        || '/functions/v1/developer-webhook-dispatch',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-dispatch-token', (select decrypted_secret from vault.decrypted_secrets where name = 'cidade_express_webhook_dispatch_token')
      ),
      body := jsonb_build_object('scheduled_at', now()),
      timeout_milliseconds := 15000
    ) as request_id;
  $job$
);
