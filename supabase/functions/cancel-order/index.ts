import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
// CORS local de proposito: o deploy isolado pelo Dashboard do Supabase envia apenas
// esta funcao e nao inclui ../_shared. Manter este helper no proprio index.ts evita
// falha de bundle sem abrir CORS indiscriminadamente em producao.
const PRODUCTION_ORIGINS = ['https://www.cidadeexpress.com.br', 'https://cidadeexpress.com.br'];
const BASE_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, asaas-access-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
};
function normalizeOrigin(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, '').replace(/\/$/, '');
}
function corsHeadersFor(req: Request): Record<string, string> {
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',').map(normalizeOrigin).filter(Boolean);
  const allowed = [...new Set([...PRODUCTION_ORIGINS, ...configured])];
  const origin = normalizeOrigin(req.headers.get('origin') ?? '');
  return {
    ...BASE_CORS_HEADERS,
    ...(allowed.includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
  };
}
function preflight(req: Request): Response {
  const headers = corsHeadersFor(req);
  const permitted = !req.headers.get('origin') || Boolean(headers['Access-Control-Allow-Origin']);
  return new Response(null, { status: permitted ? 204 : 403, headers });
}
function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' },
  });
}


class AuthError extends Error { constructor(message: string, public status = 401) { super(message); } }
function client(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL'); const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new AuthError('Supabase nao configurado', 500);
  return createClient(url, key, { auth: { persistSession: false } });
}

serve(async req => {
  if (req.method === 'OPTIONS') return preflight(req);
  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) throw new AuthError('Nao autenticado', 401);
    const db = client(); const { data: auth, error: authError } = await db.auth.getUser(token);
    if (authError || !auth.user) throw new AuthError('Token invalido ou expirado', 401);
    const { data: profile } = await db.from('users').select('user_type').eq('id', auth.user.id).maybeSingle();
    const role = profile?.user_type ?? 'client';
    const body = await req.json(); const orderId = String(body.orderId ?? ''); const reason = String(body.reason ?? '').trim();
    if (!orderId || !reason) return jsonResponse(req, { error: 'orderId e motivo sao obrigatorios' }, 400);

    const { data: order, error: orderError } = await db.from('orders').select('id,client_id,company_id,courier_id,status').eq('id', orderId).maybeSingle();
    if (orderError || !order) return jsonResponse(req, { error: 'Pedido nao encontrado' }, 404);
    let allowed = role === 'admin' || order.client_id === auth.user.id;
    if (!allowed && (role === 'company' || role === 'empresa')) {
      const { data: company } = await db.from('companies').select('owner_id').eq('id', order.company_id).maybeSingle();
      allowed = company?.owner_id === auth.user.id;
    }
    if (!allowed) return jsonResponse(req, { error: 'Sem permissao para cancelar este pedido' }, 403);
    const cancellable = ['pending', 'paid', 'accepted_by_store', 'preparing', 'ready', 'waiting_courier'];
    if (!cancellable.includes(order.status)) return jsonResponse(req, { error: `Pedido nao pode ser cancelado no status ${order.status}` }, 409);

    const now = new Date().toISOString();
    const { data: updated, error: updateError } = await db.from('orders').update({ status: 'cancelled', cancellation_reason: reason,
      cancelled_by: auth.user.id, cancelled_at: now, updated_at: now }).eq('id', order.id).in('status', cancellable)
      .select('id,status,cancellation_reason,cancelled_at').maybeSingle();
    if (updateError) throw updateError;
    if (!updated) return jsonResponse(req, { error: 'Pedido ja foi alterado por outra operacao' }, 409);

    await db.from('order_status_history').insert({ order_id: order.id, status: 'cancelled', changed_by: auth.user.id, notes: `Cancelado: ${reason}` });
    await db.from('deliveries').update({ status: 'cancelled', cancelled_at: now, cancelled_by: auth.user.id }).eq('order_id', order.id);
    if (order.courier_id) await db.from('couriers').update({ availability_status: 'online' }).eq('id', order.courier_id);
    return jsonResponse(req, { success: true, order: updated });
  } catch (error) {
    return jsonResponse(req, { error: error instanceof Error ? error.message : 'Erro interno' }, error instanceof AuthError ? error.status : 500);
  }
});
