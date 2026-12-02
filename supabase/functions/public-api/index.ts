import { serviceClient } from '../_shared/auth.ts';

const API_VERSION = '2026-11-16';
const MAX_BODY_BYTES = 256_000;
const MAX_IMPORT_ITEMS = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RATE_LIMIT_PER_MINUTE = 120;

function response(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Cidade-Express-Version': API_VERSION,
      ...extraHeaders,
    },
  });
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

type ProductInput = Record<string, unknown>;
function productFields(input: ProductInput, partial = false): Record<string, unknown> {
  const allowed = new Set(['name', 'description', 'price', 'category', 'image', 'image_url', 'stock', 'is_available']);
  for (const key of Object.keys(input)) if (!allowed.has(key)) throw new ApiError(400, 'invalid_field', `Campo nao permitido: ${key}`);
  const result: Record<string, unknown> = {};
  if (!partial || 'name' in input) {
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 200) throw new ApiError(422, 'invalid_name', 'Nome deve ter entre 1 e 200 caracteres.');
    result.name = input.name.trim();
  }
  if (!partial || 'price' in input) {
    if (typeof input.price !== 'number' || !Number.isFinite(input.price) || input.price < 0 || input.price > 1_000_000) throw new ApiError(422, 'invalid_price', 'Preco invalido.');
    result.price = input.price;
  }
  if ('description' in input) {
    if (input.description !== null && (typeof input.description !== 'string' || input.description.length > 4000)) throw new ApiError(422, 'invalid_description', 'Descricao invalida.');
    result.description = input.description;
  }
  if ('category' in input) {
    if (input.category !== null && (typeof input.category !== 'string' || input.category.length > 120)) throw new ApiError(422, 'invalid_category', 'Categoria invalida.');
    result.category = input.category;
  }
  if ('image' in input || 'image_url' in input) {
    if ('image' in input && 'image_url' in input && input.image !== input.image_url) throw new ApiError(422, 'invalid_image', 'Informe somente image ou image_url.');
    const image = 'image_url' in input ? input.image_url : input.image;
    if (image !== null && image !== '' && (typeof image !== 'string' || image.length > 2048 || !/^https:\/\/[^\s]+$/i.test(image))) throw new ApiError(422, 'invalid_image', 'Imagem deve usar URL HTTPS.');
    result.image = image || null;
  }
  if ('stock' in input) {
    if (!Number.isSafeInteger(input.stock) || (input.stock as number) < 0 || (input.stock as number) > 10_000_000) throw new ApiError(422, 'invalid_stock', 'Estoque invalido.');
    result.stock = input.stock;
  }
  if ('is_available' in input) {
    if (typeof input.is_available !== 'boolean') throw new ApiError(422, 'invalid_availability', 'Disponibilidade invalida.');
    result.is_available = input.is_available;
  }
  if (partial && Object.keys(result).length === 0) throw new ApiError(400, 'empty_update', 'Nenhum campo para atualizar.');
  return result;
}
class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
async function readJson(req: Request): Promise<Record<string, unknown>> {
  const contentType = req.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) throw new ApiError(415, 'unsupported_media_type', 'Envie application/json.');
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY_BYTES) throw new ApiError(413, 'payload_too_large', 'Payload muito grande.');
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) throw new ApiError(413, 'payload_too_large', 'Payload muito grande.');
  let body: unknown;
  try { body = JSON.parse(raw); } catch { throw new ApiError(400, 'invalid_json', 'JSON invalido.'); }
  if (!body || Array.isArray(body) || typeof body !== 'object') throw new ApiError(400, 'invalid_json', 'Objeto JSON obrigatorio.');
  return body as Record<string, unknown>;
}
Deno.serve(async (req) => {
  const requestId = crypto.randomUUID();
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'x-api-key, content-type, idempotency-key', 'Access-Control-Max-Age': '600' } });
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return response({ error: { code: 'method_not_allowed', message: 'Metodo nao permitido.' }, request_id: requestId }, 405, { Allow: 'GET, POST, PUT, PATCH, DELETE, OPTIONS' });

  const rawKey = (req.headers.get('x-api-key') || '').trim();
  if (!rawKey.startsWith('ce_live_') || rawKey.length < 40) {
    return response({ error: { code: 'unauthorized', message: 'Chave API ausente ou invalida.' }, request_id: requestId }, 401);
  }

  const supabase = serviceClient();
  const keyHash = await sha256(rawKey);
  const { data: key } = await supabase.from('developer_api_keys')
    .select('id,app_id,expires_at,revoked_at').eq('key_hash', keyHash).maybeSingle();
  if (!key || key.revoked_at || (key.expires_at && new Date(key.expires_at) <= new Date())) {
    return response({ error: { code: 'unauthorized', message: 'Chave API revogada, expirada ou invalida.' }, request_id: requestId }, 401);
  }

  const { data: app } = await supabase.from('developer_apps')
    .select('id,company_id,status').eq('id', key.app_id).maybeSingle();
  if (!app || app.status !== 'active') {
    return response({ error: { code: 'forbidden', message: 'Modulo de API suspenso ou inativo.' }, request_id: requestId }, 403);
  }

  const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
  const { count } = await supabase.from('developer_api_request_logs')
    .select('id', { count: 'exact', head: true }).eq('key_id', key.id).gte('created_at', oneMinuteAgo);
  const remaining = Math.max(0, RATE_LIMIT_PER_MINUTE - (count || 0) - 1);
  const rateHeaders = {
    'X-RateLimit-Limit': String(RATE_LIMIT_PER_MINUTE),
    'X-RateLimit-Remaining': String(remaining),
    'X-Request-Id': requestId,
  };
  if ((count || 0) >= RATE_LIMIT_PER_MINUTE) {
    await supabase.from('developer_api_request_logs').insert({
      app_id: app.id, key_id: key.id, method: req.method, path: new URL(req.url).pathname,
      response_status: 429, request_id: requestId,
    });
    return response({ error: { code: 'rate_limit_exceeded', message: 'Limite de 120 requisicoes por minuto excedido.' }, request_id: requestId }, 429, { ...rateHeaders, 'Retry-After': '60' });
  }

  const url = new URL(req.url);
  const marker = '/public-api';
  const relativePath = url.pathname.includes(marker) ? url.pathname.slice(url.pathname.indexOf(marker) + marker.length) : url.pathname;
  const parsedLimit = Number(url.searchParams.get('limit') || 50);
  const parsedOffset = Number(url.searchParams.get('offset') || 0);
  const limit = Number.isSafeInteger(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 50;
  const offset = Number.isSafeInteger(parsedOffset) ? Math.min(Math.max(parsedOffset, 0), 100000) : 0;
  let status = 200;
  let payload: unknown;

  try {
    if (req.method === 'GET' && relativePath === '/v1/store') {
      const { data, error } = await supabase.from('companies')
        .select('id,name,description,logo_url,status,is_open,updated_at').eq('id', app.company_id).single();
      if (error) throw error;
      payload = { data, request_id: requestId };
    } else if (req.method === 'GET' && relativePath === '/v1/products') {
      const { data, error, count: total } = await supabase.from('products')
        .select('id,name,description,price,image,category,is_available,stock,created_at', { count: 'exact' })
        .eq('company_id', app.company_id).order('created_at', { ascending: false }).range(offset, offset + limit - 1);
      if (error) throw error;
      payload = { data: data || [], pagination: { limit, offset, total: total || 0 }, request_id: requestId };
    } else if (req.method === 'GET' && /^\/v1\/products\/[0-9a-f-]+$/i.test(relativePath)) {
      const id = relativePath.split('/').pop() || '';
      if (!UUID_RE.test(id)) throw new ApiError(400, 'invalid_id', 'ID invalido.');
      const { data, error } = await supabase.from('products').select('id,name,description,price,image,category,is_available,stock,created_at')
        .eq('id', id).eq('company_id', app.company_id).maybeSingle();
      if (error) throw error;
      if (!data) throw new ApiError(404, 'not_found', 'Produto nao encontrado.');
      payload = { data, request_id: requestId };
    } else if (req.method === 'POST' && relativePath === '/v1/products') {
      const input = await readJson(req);
      const fields = productFields(input);
      const { data, error } = await supabase.from('products').insert({ ...fields, company_id: app.company_id }).select('id,name,price,stock,is_available').single();
      if (error) throw error;
      status = 201;
      payload = { data, request_id: requestId };
    } else if (req.method === 'POST' && relativePath === '/v1/products/import') {
      const input = await readJson(req);
      if (!Array.isArray(input.products) || input.products.length === 0 || input.products.length > MAX_IMPORT_ITEMS) throw new ApiError(422, 'invalid_batch', 'Envie entre 1 e 100 produtos.');
      if (input.source !== undefined && (typeof input.source !== 'string' || !/^[a-zA-Z0-9_-]{2,60}$/.test(input.source))) throw new ApiError(422, 'invalid_source', 'Origem invalida.');
      const source = String(input.source || 'external');
      const items = input.products as unknown[];
      const seen = new Set<string>();
      const results: unknown[] = [];
      for (let i = 0; i < items.length; i++) {
        try {
          const entry = items[i];
          if (!entry || Array.isArray(entry) || typeof entry !== 'object') throw new ApiError(422, 'invalid_product', 'Produto invalido.');
          const item = entry as Record<string, unknown>;
          const externalId = item.external_id;
          if (typeof externalId !== 'string' || !externalId.trim() || externalId.length > 200) throw new ApiError(422, 'invalid_external_id', 'external_id obrigatorio (ate 200 caracteres).');
          const normalizedId = externalId.trim();
          if (seen.has(normalizedId)) throw new ApiError(422, 'duplicate_external_id', 'external_id duplicado no lote.');
          seen.add(normalizedId);
          const { external_id: _externalId, ...product } = item;
          const fields = productFields(product);
          const { data: link, error: linkError } = await supabase.from('developer_product_import_links')
            .select('product_id').eq('company_id', app.company_id).eq('source', source).eq('external_id', normalizedId).maybeSingle();
          if (linkError) throw linkError;
          if (link) {
            const { data, error } = await supabase.from('products').update(fields).eq('company_id', app.company_id).eq('id', link.product_id).select('id').maybeSingle();
            if (error || !data) throw error || new ApiError(409, 'missing_product', 'Produto vinculado nao encontrado.');
            results.push({ index: i, external_id: normalizedId, id: data.id, action: 'updated' });
          } else {
            const { data, error } = await supabase.from('products').insert({ ...fields, company_id: app.company_id }).select('id').single();
            if (error) throw error;
            const { error: mapError } = await supabase.from('developer_product_import_links').insert({ company_id: app.company_id, source, external_id: normalizedId, product_id: data.id });
            if (mapError) {
              await supabase.from('products').delete().eq('company_id', app.company_id).eq('id', data.id);
              throw mapError;
            }
            results.push({ index: i, external_id: normalizedId, id: data.id, action: 'created' });
          }
        } catch (error) {
          results.push({ index: i, action: 'error', code: error instanceof ApiError ? error.code : 'database_error', message: error instanceof ApiError ? error.message : 'Falha ao importar produto.' });
        }
      }
      const failed = results.filter((r) => (r as {action: string}).action === 'error').length;
      status = failed ? 207 : 200;
      payload = { data: results, summary: { total: items.length, succeeded: items.length - failed, failed }, request_id: requestId };
    } else if (['PUT', 'PATCH', 'DELETE'].includes(req.method) && /^\/v1\/products\/[0-9a-f-]+$/i.test(relativePath)) {
      const id = relativePath.split('/').pop() || '';
      if (!UUID_RE.test(id)) throw new ApiError(400, 'invalid_id', 'ID invalido.');
      if (req.method === 'DELETE') {
        // Desativacao conservadora: nao remove historico de pedidos nem vinculos externos.
        const { data, error } = await supabase.from('products').update({ is_available: false }).eq('company_id', app.company_id).eq('id', id).select('id,is_available').maybeSingle();
        if (error) throw error;
        if (!data) throw new ApiError(404, 'not_found', 'Produto nao encontrado.');
        payload = { data, deleted: false, deactivated: true, request_id: requestId };
      } else {
        const fields = productFields(await readJson(req), req.method === 'PATCH');
        const { data, error } = await supabase.from('products').update(fields).eq('company_id', app.company_id).eq('id', id).select('id,name,price,stock,is_available').maybeSingle();
        if (error) throw error;
        if (!data) throw new ApiError(404, 'not_found', 'Produto nao encontrado.');
        payload = { data, request_id: requestId };
      }
    } else if (req.method === 'GET' && relativePath === '/v1/orders') {
      const { data, error, count: total } = await supabase.from('orders')
        .select('id,status,payment_status,total_price,fulfillment_type,created_at,updated_at', { count: 'exact' })
        .eq('company_id', app.company_id).order('created_at', { ascending: false }).range(offset, offset + limit - 1);
      if (error) throw error;
      payload = { data: data || [], pagination: { limit, offset, total: total || 0 }, request_id: requestId };
    } else if (req.method === 'GET' && relativePath.startsWith('/v1/orders/')) {
      const orderId = relativePath.split('/').pop() || '';
      const { data, error } = await supabase.from('orders')
        .select('id,status,payment_status,total_price,fulfillment_type,created_at,updated_at')
        .eq('id', orderId).eq('company_id', app.company_id).maybeSingle();
      if (error) throw error;
      if (!data) {
        status = 404;
        payload = { error: { code: 'not_found', message: 'Pedido nao encontrado.' }, request_id: requestId };
      } else payload = { data, request_id: requestId };
    } else {
      status = 404;
      payload = { error: { code: 'not_found', message: 'Endpoint inexistente.' }, request_id: requestId };
    }
  } catch (error) {
    status = error instanceof ApiError ? error.status : 500;
    if (!(error instanceof ApiError)) console.error('public-api', requestId, error);
    payload = { error: { code: error instanceof ApiError ? error.code : 'internal_error', message: error instanceof ApiError ? error.message : 'Falha temporaria na API.' }, request_id: requestId };
  }

  await Promise.all([
    supabase.from('developer_api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', key.id),
    supabase.from('developer_api_request_logs').insert({
      app_id: app.id, key_id: key.id, method: req.method, path: relativePath,
      response_status: status, request_id: requestId,
    }),
  ]);

  return response(payload, status, rateHeaders);
});
