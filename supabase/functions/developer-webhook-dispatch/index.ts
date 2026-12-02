import { requireUser, serviceClient, timingSafeEqual } from '../_shared/auth.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
}

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(signature));
}

async function derivedSecret(endpointId: string, version: number): Promise<string> {
  const master = Deno.env.get('DEVELOPER_WEBHOOK_MASTER_SECRET') || '';
  if (master.length < 32) throw new Error('DEVELOPER_WEBHOOK_MASTER_SECRET ausente ou fraco');
  return `whsec_${await hmac(master, `${endpointId}:${version}`)}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Metodo nao permitido' }, 405);

  try {
    const configuredToken = Deno.env.get('DEVELOPER_WEBHOOK_DISPATCH_TOKEN') || '';
    const suppliedToken = req.headers.get('x-dispatch-token') || '';
    let authorized = configuredToken.length >= 32 && timingSafeEqual(configuredToken, suppliedToken);
    if (!authorized && req.headers.get('authorization')) {
      const user = await requireUser(req);
      const principal = (Deno.env.get('PRINCIPAL_ADMIN_EMAIL') || 'contato@idenweb.com.br').toLowerCase();
      authorized = user.role === 'admin' && user.email?.toLowerCase() === principal;
    }
    if (!authorized) return jsonResponse(req, { error: 'Nao autorizado' }, 401);

    const supabase = serviceClient();
    const { data: deliveries, error } = await supabase.rpc('claim_developer_webhook_deliveries', { p_limit: 25 });
    if (error) throw error;

    let delivered = 0;
    let retried = 0;
    let dead = 0;

    for (const delivery of deliveries || []) {
      const { data: endpoint } = await supabase.from('developer_webhook_endpoints')
        .select('id,url,is_active,secret_version').eq('id', delivery.endpoint_id).maybeSingle();
      if (!endpoint?.is_active) {
        await supabase.from('developer_webhook_deliveries').update({
          status: 'dead', last_error: 'Endpoint removido ou inativo', updated_at: new Date().toISOString(),
        }).eq('id', delivery.id);
        dead++;
        continue;
      }

      const timestamp = String(Math.floor(Date.now() / 1000));
      const body = JSON.stringify(delivery.payload);
      const secret = await derivedSecret(endpoint.id, endpoint.secret_version);
      const signature = await hmac(secret, `${timestamp}.${body}`);
      let responseStatus: number | null = null;
      let failure = '';
      try {
        const outbound = await fetch(endpoint.url, {
          method: 'POST',
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'CidadeExpress-Webhooks/1.0',
            'X-Cidade-Express-Event': delivery.event_type,
            'X-Cidade-Express-Delivery': delivery.id,
            'X-Cidade-Express-Timestamp': timestamp,
            'X-Cidade-Express-Signature': `sha256=${signature}`,
          },
          body,
        });
        responseStatus = outbound.status;
        if (outbound.status >= 200 && outbound.status < 300) {
          await supabase.from('developer_webhook_deliveries').update({
            status: 'delivered', delivered_at: new Date().toISOString(),
            last_response_status: outbound.status, last_error: null, updated_at: new Date().toISOString(),
          }).eq('id', delivery.id);
          delivered++;
          continue;
        }
        failure = `HTTP ${outbound.status}`;
      } catch (requestError) {
        failure = requestError instanceof Error ? requestError.message : 'Falha de rede';
      }

      const exhausted = delivery.attempts >= 8;
      const retryMinutes = Math.min(60, 2 ** Math.min(delivery.attempts, 6));
      await supabase.from('developer_webhook_deliveries').update({
        status: exhausted ? 'dead' : 'pending',
        next_attempt_at: new Date(Date.now() + retryMinutes * 60_000).toISOString(),
        last_response_status: responseStatus,
        last_error: failure.slice(0, 500),
        updated_at: new Date().toISOString(),
      }).eq('id', delivery.id);
      if (exhausted) dead++; else retried++;
    }

    return jsonResponse(req, { claimed: (deliveries || []).length, delivered, retried, dead });
  } catch (error) {
    console.error('developer-webhook-dispatch', error);
    return jsonResponse(req, { error: error instanceof Error ? error.message : 'Erro interno' }, 500);
  }
});
