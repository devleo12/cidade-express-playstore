import { AuthError, requireUser } from '../_shared/auth.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';

const ALLOWED_EVENTS = new Set([
  'order.created',
  'order.updated',
  'product.created',
  'product.updated',
]);

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

function randomToken(size = 32): string {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function deriveWebhookSecret(endpointId: string, version: number): Promise<string> {
  const master = Deno.env.get('DEVELOPER_WEBHOOK_MASTER_SECRET');
  if (!master || master.length < 32) {
    throw new AuthError('DEVELOPER_WEBHOOK_MASTER_SECRET ausente ou fraco', 500);
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(master),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${endpointId}:${version}`),
  );
  return `whsec_${bytesToHex(new Uint8Array(signature))}`;
}

function validateWebhookUrl(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 2048) throw new AuthError('URL de webhook invalida', 400);
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new AuthError('URL de webhook invalida', 400);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new AuthError('Use HTTPS sem credenciais ou porta personalizada', 400);
  }
  const host = url.hostname.toLowerCase();
  const forbidden = host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') ||
    host === '0.0.0.0' || host === '127.0.0.1' || host === '::1' ||
    /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (forbidden) throw new AuthError('O webhook deve apontar para um host publico', 400);
  url.hash = '';
  return url.toString();
}

function principalEmail(): string {
  return (Deno.env.get('PRINCIPAL_ADMIN_EMAIL') || 'contato@idenweb.com.br').trim().toLowerCase();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Metodo nao permitido' }, 405);

  try {
    const ctx = await requireUser(req);
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action || 'status');

    const getCompany = async () => {
      if (ctx.role !== 'company') throw new AuthError('Acesso exclusivo para lojas', 403);
      const { data, error } = await ctx.supabase.from('companies')
        .select('id,name,owner_id').eq('owner_id', ctx.userId).maybeSingle();
      if (error) throw error;
      if (!data) throw new AuthError('Loja nao encontrada para este usuario', 404);
      return data;
    };

    if (action === 'admin_requests') {
      if (ctx.role !== 'admin' || ctx.email?.toLowerCase() !== principalEmail()) {
        throw new AuthError('Somente o Administrador Principal pode aprovar o modulo de API', 403);
      }
      const { data: tickets, error } = await ctx.supabase.from('support_tickets')
        .select('id,user_id,subject,message,status,created_at,updated_at')
        .eq('category', 'developer_api_access').order('created_at', { ascending: false });
      if (error) throw error;
      const rows = await Promise.all((tickets || []).map(async (ticket) => {
        const { data: company } = await ctx.supabase.from('companies')
          .select('id,name,cnpj').eq('owner_id', ticket.user_id).maybeSingle();
        const { data: app } = company ? await ctx.supabase.from('developer_apps')
          .select('id,status,client_id,approved_at').eq('company_id', company.id).maybeSingle() : { data: null };
        return { ...ticket, company, app };
      }));
      return jsonResponse(req, { requests: rows });
    }

    if (action === 'approve_access') {
      if (ctx.role !== 'admin' || ctx.email?.toLowerCase() !== principalEmail()) {
        throw new AuthError('Somente o Administrador Principal pode aprovar o modulo de API', 403);
      }
      const ticketId = String(body.ticketId || '');
      const { data: ticket, error: ticketError } = await ctx.supabase.from('support_tickets')
        .select('id,user_id,status,category').eq('id', ticketId).maybeSingle();
      if (ticketError) throw ticketError;
      if (!ticket || ticket.category !== 'developer_api_access') throw new AuthError('Solicitacao invalida', 404);
      const { data: company, error: companyError } = await ctx.supabase.from('companies')
        .select('id,name,owner_id').eq('owner_id', ticket.user_id).maybeSingle();
      if (companyError) throw companyError;
      if (!company) throw new AuthError('Loja da solicitacao nao encontrada', 404);
      const { data: app, error: appError } = await ctx.supabase.from('developer_apps').upsert({
        company_id: company.id,
        owner_id: company.owner_id,
        status: 'active',
        approved_ticket_id: ticket.id,
        approved_by: ctx.userId,
        approved_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'company_id' }).select('id,client_id,status,approved_at').single();
      if (appError) throw appError;
      const { error: updateError } = await ctx.supabase.from('support_tickets')
        .update({ status: 'resolved', updated_at: new Date().toISOString() }).eq('id', ticket.id);
      if (updateError) throw updateError;
      await ctx.supabase.from('notifications').insert({
        user_id: company.owner_id,
        title: 'Modulo de API aprovado',
        message: 'O acesso da sua loja foi aprovado. Abra Suporte > Desenvolvedor para criar sua chave.',
        type: 'developer_api_approved',
        data: { app_id: app.id },
      });
      return jsonResponse(req, { app });
    }

    const company = await getCompany();

    if (action === 'request_access') {
      const useCase = String(body.useCase || '').trim();
      if (useCase.length < 20 || useCase.length > 2000) {
        throw new AuthError('Descreva o uso pretendido em 20 a 2000 caracteres', 400);
      }
      const { data: activeApp } = await ctx.supabase.from('developer_apps')
        .select('id,status').eq('company_id', company.id).maybeSingle();
      if (activeApp?.status === 'active') return jsonResponse(req, { alreadyActive: true });
      const { data: existing } = await ctx.supabase.from('support_tickets')
        .select('id,status').eq('user_id', ctx.userId).eq('category', 'developer_api_access')
        .in('status', ['open', 'in_progress']).order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (existing) return jsonResponse(req, { ticket: existing, alreadyPending: true });
      const { data: ticket, error } = await ctx.supabase.from('support_tickets').insert({
        user_id: ctx.userId,
        subject: `Ativacao do modulo de API - ${company.name}`,
        message: useCase,
        priority: 'medium',
        recipient_type: 'admin',
        category: 'developer_api_access',
      }).select('id,status,created_at').single();
      if (error) throw error;
      return jsonResponse(req, { ticket }, 201);
    }

    const { data: app, error: appError } = await ctx.supabase.from('developer_apps')
      .select('id,company_id,client_id,status,approved_at').eq('company_id', company.id).maybeSingle();
    if (appError) throw appError;

    if (action === 'status') {
      const { data: request } = await ctx.supabase.from('support_tickets')
        .select('id,status,created_at,updated_at').eq('user_id', ctx.userId)
        .eq('category', 'developer_api_access').order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (!app) return jsonResponse(req, { company, app: null, request, keys: [], webhooks: [] });
      const [{ data: keys }, { data: webhooks }] = await Promise.all([
        ctx.supabase.from('developer_api_keys')
          .select('id,key_prefix,last_four,name,created_at,last_used_at,expires_at,revoked_at')
          .eq('app_id', app.id).order('created_at', { ascending: false }),
        ctx.supabase.from('developer_webhook_endpoints')
          .select('id,url,description,events,is_active,created_at,updated_at')
          .eq('app_id', app.id).order('created_at', { ascending: false }),
      ]);
      return jsonResponse(req, { company, app, request, keys: keys || [], webhooks: webhooks || [] });
    }

    if (!app || app.status !== 'active') throw new AuthError('Modulo de API ainda nao esta ativo', 403);

    if (action === 'create_key') {
      const name = String(body.name || 'Chave principal').trim().slice(0, 80) || 'Chave principal';
      const secret = `ce_live_${randomToken(32)}`;
      const keyHash = await sha256(secret);
      const validity = String(body.validity || 'never');
      const validityDays: Record<string, number> = { '7d': 7, '30d': 30, '90d': 90, '180d': 180, '365d': 365 };
      if (validity !== 'never' && !(validity in validityDays)) throw new AuthError('Prazo de validade invalido', 400);
      const expiresAt = validity === 'never' ? null : new Date(Date.now() + validityDays[validity] * 86400000).toISOString();
      const { data: key, error } = await ctx.supabase.from('developer_api_keys').insert({
        app_id: app.id,
        key_prefix: secret.slice(0, 16),
        key_hash: keyHash,
        last_four: secret.slice(-4),
        name,
        expires_at: expiresAt,
        created_by: ctx.userId,
      }).select('id,key_prefix,last_four,name,created_at,expires_at').single();
      if (error) throw error;
      return jsonResponse(req, { key, secret, warning: 'Copie agora. Esta chave nao sera exibida novamente.' }, 201);
    }

    if (action === 'revoke_key') {
      const keyId = String(body.keyId || '');
      if (String(body.confirmation || '') !== 'EXCLUIR') throw new AuthError('Digite EXCLUIR para confirmar', 400);
      const { error } = await ctx.supabase.from('developer_api_keys')
        .update({ revoked_at: new Date().toISOString() }).eq('id', keyId).eq('app_id', app.id);
      if (error) throw error;
      return jsonResponse(req, { ok: true });
    }

    if (action === 'create_webhook') {
      const url = validateWebhookUrl(body.url);
      const events = Array.isArray(body.events) ? body.events.map(String) : [];
      if (!events.length || events.some((event) => !ALLOWED_EVENTS.has(event))) {
        throw new AuthError('Selecione ao menos um evento permitido', 400);
      }
      const { data: endpoint, error } = await ctx.supabase.from('developer_webhook_endpoints').insert({
        app_id: app.id,
        url,
        description: String(body.description || '').trim().slice(0, 120),
        events: [...new Set(events)],
      }).select('id,url,description,events,is_active,created_at').single();
      if (error) throw error;
      const signingSecret = await deriveWebhookSecret(endpoint.id, 1);
      return jsonResponse(req, {
        webhook: endpoint,
        signingSecret,
        warning: 'Copie agora. O segredo de assinatura nao sera exibido novamente.',
      }, 201);
    }

    if (action === 'rotate_webhook_secret') {
      const endpointId = String(body.endpointId || '');
      const { data: current } = await ctx.supabase.from('developer_webhook_endpoints')
        .select('id,secret_version').eq('id', endpointId).eq('app_id', app.id).maybeSingle();
      if (!current) throw new AuthError('Webhook nao encontrado', 404);
      const version = current.secret_version + 1;
      const { error } = await ctx.supabase.from('developer_webhook_endpoints')
        .update({ secret_version: version, updated_at: new Date().toISOString() })
        .eq('id', endpointId).eq('app_id', app.id);
      if (error) throw error;
      return jsonResponse(req, { signingSecret: await deriveWebhookSecret(endpointId, version) });
    }

    if (action === 'toggle_webhook') {
      const endpointId = String(body.endpointId || '');
      const { error } = await ctx.supabase.from('developer_webhook_endpoints')
        .update({ is_active: Boolean(body.active), updated_at: new Date().toISOString() })
        .eq('id', endpointId).eq('app_id', app.id);
      if (error) throw error;
      return jsonResponse(req, { ok: true });
    }

    if (action === 'delete_webhook') {
      const endpointId = String(body.endpointId || '');
      const { error } = await ctx.supabase.from('developer_webhook_endpoints')
        .delete().eq('id', endpointId).eq('app_id', app.id);
      if (error) throw error;
      return jsonResponse(req, { ok: true });
    }

    throw new AuthError('Acao desconhecida', 400);
  } catch (error) {
    const status = error instanceof AuthError ? error.status : 500;
    const message = error instanceof Error ? error.message : 'Erro interno';
    console.error('developer-portal', { status, message });
    return jsonResponse(req, { error: message }, status);
  }
});
