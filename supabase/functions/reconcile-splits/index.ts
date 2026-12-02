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

Deno.serve(async(req)=>{
 if(req.method==='OPTIONS')return preflight(req)
 try{
  const token=(req.headers.get('Authorization')||'').replace(/^Bearer\s+/i,'')
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}})
  const {data:{user}}=await db.auth.getUser(token);if(!user)return jsonResponse(req,{error:'Nao autenticado'},401)
  const {data:profile}=await db.from('users').select('user_type').eq('id',user.id).single();if(profile?.user_type!=='admin')return jsonResponse(req,{error:'Acesso negado'},403)
  const env=Deno.env.get('ASAAS_ENVIRONMENT')==='production'?'production':'sandbox',key=Deno.env.get('ASAAS_API_KEY')||'',base=env==='production'?'https://api.asaas.com/v3':'https://api-sandbox.asaas.com/v3'
  const headers={access_token:key,'User-Agent':Deno.env.get('ASAAS_USER_AGENT')||'CidadeExpress/1.0'}
  const [statsRes,firstSplitsRes]=await Promise.all([fetch(`${base}/finance/split/statistics`,{headers}),fetch(`${base}/payments/splits/paid?limit=100&offset=0`,{headers})])
  if(!statsRes.ok||!firstSplitsRes.ok)throw new Error(`Asaas reconciliation failed (${statsRes.status}/${firstSplitsRes.status})`)
  const providerStats=await statsRes.json()
  let splitBody=await firstSplitsRes.json()
  const splits=Array.isArray(splitBody?.data)?[...splitBody.data]:[]
  // Reconciliation is bounded to avoid unbounded retries or runtime exhaustion.
  // A subsequent run continues to observe the same idempotent provider records.
  let offset=splits.length
  while(splitBody?.hasMore===true && offset<2000){
   const pageRes=await fetch(`${base}/payments/splits/paid?limit=100&offset=${offset}`,{headers})
   if(!pageRes.ok)throw new Error(`Asaas split page failed (${pageRes.status})`)
   splitBody=await pageRes.json()
   const page=Array.isArray(splitBody?.data)?splitBody.data:[]
   if(page.length===0)break
   splits.push(...page);offset+=page.length
  }
  for(const split of splits){
   if(!split.payment?.id&&!split.paymentId)continue
   const paymentId=split.payment?.id||split.paymentId
   const mapped=split.status==='DONE'?'PAYMENT_SPLIT_DONE':split.status==='CANCELLED'?'PAYMENT_SPLIT_CANCELLED':null
   if(mapped)await db.rpc('apply_provider_split_event',{p_provider_payment_id:paymentId,p_event_type:mapped,p_split_id:split.id,p_payload:split})
  }
  const {data:local}=await db.from('payment_allocations').select('company_split_actual,provider_split_status')
  const done=(local||[]).filter(x=>x.provider_split_status==='DONE').reduce((s,x)=>s+Number(x.company_split_actual||0),0),pending=(local||[]).filter(x=>!['DONE','CANCELLED','REFUNDED'].includes(String(x.provider_split_status))).reduce((s,x)=>s+Number(x.company_split_actual||0),0)
  const providerDone=Number(providerStats?.totalValueDone??providerStats?.doneValue??done),mismatch=Math.abs(providerDone-done)>.01
  await db.from('provider_split_stat_snapshots').insert({environment:env,provider_payload:providerStats,local_done_amount:done,local_pending_amount:pending,has_mismatch:mismatch})
  return jsonResponse(req,{provider:providerStats,local:{done,pending},hasMismatch:mismatch,syncedSplits:splits.length,syncedAt:new Date().toISOString()})
 }catch(error){console.error('[reconcile-splits]',error);return jsonResponse(req,{error:'Nao foi possivel reconciliar os splits'},502)}
})
