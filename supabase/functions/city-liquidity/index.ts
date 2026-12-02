import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
// CORS local de proposito: o deploy isolado pelo Dashboard do Supabase envia apenas
// esta funcao e nao inclui ../_shared. Manter este helper no proprio index.ts evita
// falha de bundle sem abrir CORS indiscriminadamente em producao.
const PRODUCTION_ORIGINS = ['https://www.cidadeexpress.com.br'];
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

Deno.serve(async(req)=>{if(req.method==='OPTIONS')return preflight(req);try{const token=(req.headers.get('Authorization')||'').replace(/^Bearer\s+/i,''),db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}}),{data:{user}}=await db.auth.getUser(token);if(!user)return jsonResponse(req,{error:'Nao autenticado'},401);const{data:profile}=await db.from('users').select('user_type').eq('id',user.id).single();if(profile?.user_type!=='admin')return jsonResponse(req,{error:'Acesso negado'},403);const{data,error}=await db.rpc('get_city_liquidity_metrics');if(error)throw error;return jsonResponse(req,{cities:data||[],generatedAt:new Date().toISOString()})}catch(error){console.error('[city-liquidity]',error);return jsonResponse(req,{error:'Nao foi possivel calcular a liquidez das cidades'},500)}})
