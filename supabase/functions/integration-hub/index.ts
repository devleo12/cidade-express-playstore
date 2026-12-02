import { AuthError, requireUser } from '../_shared/auth.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.116.0';

const COMZYRA_URL = (Deno.env.get('COMZYRA_SUPABASE_URL') || 'https://tbdkzsjvgaaztjojklux.supabase.co').replace(/\/$/, '');
const COMZYRA_APP_URL = (Deno.env.get('COMZYRA_APP_URL') || 'https://app.comzyra.com.br').replace(/\/$/, '');
const INTEGRATIONS_PATH = '/business/integrations';
const SCOPES = ['catalogo:read','produtos:write','pedidos:read','pedidos:write','clientes:read','clientes:write','estoque:read','logistica:read'];
const encoder = new TextEncoder();

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const fromB64 = (value: string) => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
const random = (size = 32) => b64(crypto.getRandomValues(new Uint8Array(size)));
const digest = async (value: string) => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));

async function encryptionKey() {
  const secret = Deno.env.get('EXTERNAL_INTEGRATION_MASTER_KEY') || Deno.env.get('DEVELOPER_WEBHOOK_MASTER_SECRET') || '';
  if (secret.length < 32) throw new AuthError('Chave mestra de integrações ausente ou fraca', 500);
  const material = await crypto.subtle.digest('SHA-256', encoder.encode(`external-integration-v1:${secret}`));
  return crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encrypt(value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encryptionKey(), encoder.encode(value));
  return { ciphertext: b64(new Uint8Array(encrypted)), iv: b64(iv) };
}

async function decrypt(ciphertext: string, iv: string) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, await encryptionKey(), fromB64(ciphertext));
  return new TextDecoder().decode(plain);
}

function redirectResponse(location: string) {
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

async function comzyraRequest(action: string, payload: Record<string, unknown>) {
  const response = await fetch(`${COMZYRA_URL}/functions/v1/cidade-express-oauth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...payload }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new AuthError(body.error || 'O Comzyra não respondeu à conexão', response.status);
  return body;
}

async function entitlementUntil(db:any, companyId:string): Promise<string|null> {
  const now = new Date().toISOString();
  const [paid,promo] = await Promise.all([
    db.from('comzyra_api_subscriptions').select('status,last_payment_status,paid_through').eq('company_id',companyId).maybeSingle(),
    db.from('comzyra_api_promotional_grants').select('expires_at').eq('company_id',companyId).is('revoked_at',null).lte('starts_at',now).gt('expires_at',now).order('expires_at',{ascending:false}).limit(1).maybeSingle()
  ]);
  if(paid.error||promo.error) throw new AuthError('Falha na verificação do benefício Comzyra',503);
  const a=paid.data, paidEnd=a?.status==='authorized'&&a?.last_payment_status==='approved'&&a.paid_through&&Date.parse(a.paid_through)>Date.now()?String(a.paid_through):null;
  const promoEnd=promo.data?.expires_at?String(promo.data.expires_at):null;
  return paidEnd && promoEnd ? (Date.parse(paidEnd)>Date.parse(promoEnd)?paidEnd:promoEnd) : paidEnd||promoEnd;
}
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  const url = new URL(req.url);
  const isCallback = req.method === 'GET' && url.pathname.endsWith('/callback');
  try {
    if (isCallback) {
      const rawState = url.searchParams.get('state') || '';
      const code = url.searchParams.get('code') || '';
      const providerError = url.searchParams.get('error') || '';
      const stateHash = await digest(rawState);
      // Callback não possui sessão do usuário; estado + PKCE protegem o fluxo.
      const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
      const fail = (message: string) => redirectResponse(`https://www.cidadeexpress.com.br${INTEGRATIONS_PATH}?provider=comzyra&result=error&message=${encodeURIComponent(message)}`);
      if (providerError === 'access_denied') return fail('Autorização cancelada no Comzyra.');
      const now = new Date().toISOString();
      const { data: state, error: stateError } = await db.from('external_integration_states')
        .select('*').eq('provider','comzyra').eq('state_hash',stateHash).is('consumed_at',null).gt('expires_at',now).maybeSingle();
      if (stateError || !state) return fail('A autorização expirou. Inicie novamente.');
      const usesPro = state.authorization_mode === 'comzyra_pro';
      if (!(usesPro ? /^czp_[A-Za-z0-9_-]{43}$/ : /^czo_[A-Za-z0-9_-]{43}$/).test(code)) {
        return fail('O código não corresponde à autorização iniciada.');
      }
      const { data: merchant, error: merchantError } = await db.from('companies').select('id')
        .eq('id',state.company_id).eq('owner_id',state.user_id).eq('status','aprovado').maybeSingle();
      if (merchantError || !merchant) return fail('A titularidade ou a situação da loja mudou. Inicie novamente.');
      const { data: claim, error: claimError } = await db.from('external_integration_states')
        .update({consumed_at:now,code_verifier:''}).eq('id',state.id).is('consumed_at',null).select('id').maybeSingle();
      if (claimError || !claim) return fail('A autorização já foi utilizada. Inicie novamente.');
      const entitlementExpiresAt = usesPro ? null : await entitlementUntil(db,state.company_id);
      if (!usesPro && !entitlementExpiresAt) return fail('O benefício Comzyra não está ativo.');
      const callback = `${Deno.env.get('SUPABASE_URL')}/functions/v1/integration-hub/callback`;
      let exchanged;
      try {
        exchanged = await comzyraRequest(usesPro?'exchange_pro':'exchange', {
          code, code_verifier:state.code_verifier, redirect_uri:callback, entitlement_expires_at:entitlementExpiresAt,
        });
      } catch (error) {
        return fail(error instanceof AuthError ? error.message : 'Não foi possível autorizar no Comzyra.');
      }

      try {
        const { data: existing, error: existingError } = await db.from('external_integration_connections')
          .select('id,external_account_id,external_credential_ciphertext,external_credential_iv,updated_at')
          .eq('company_id',state.company_id).eq('provider','comzyra').neq('status','disconnected').maybeSingle();
        if (existingError) throw existingError;
        const { data: previous, error: previousError } = existing ? {data:existing,error:null} : await db.from('external_integration_connections')
          .select('external_account_id').eq('company_id',state.company_id).eq('provider','comzyra')
          .order('updated_at',{ascending:false}).limit(1).maybeSingle();
        if (previousError) throw previousError;
        if (previous?.external_account_id !== exchanged.account.id) {
          const { count, error } = await db.from('comzyra_product_links').select('id',{count:'exact',head:true}).eq('company_id',state.company_id);
          if (error) throw error;
          if (count) throw new AuthError('Esta loja já tem produtos vinculados a outro catálogo. Solicite a conciliação antes de trocar a conta.',409);
        }
        const encrypted = await encrypt(exchanged.access_key);
        const connection = {
          company_id:state.company_id, provider:'comzyra', status:'active',
          access_source:usesPro?'comzyra_pro':'city_express',
          external_account_id:exchanged.account.id, external_account_name:exchanged.account.name,
          external_credential_ciphertext:encrypted.ciphertext, external_credential_iv:encrypted.iv,
          external_key_id:exchanged.key_id, scopes:exchanged.scopes, connected_by:state.user_id,
          connected_at:now, disconnected_at:null, last_error:null, updated_at:now,
        };
        const saved = existing
          ? await db.from('external_integration_connections').update(connection).eq('id',existing.id)
            .eq('updated_at',existing.updated_at).select('id').maybeSingle()
          : await db.from('external_integration_connections').insert(connection).select('id').single();
        if (saved.error || !saved.data) throw new Error('Não foi possível registrar a conexão.');
        if (existing?.external_credential_ciphertext && existing.external_credential_iv) {
          try {
            const oldKey = await decrypt(existing.external_credential_ciphertext,existing.external_credential_iv);
            await comzyraRequest('revoke_key',{access_key:oldKey});
          } catch { console.error('Falha ao revogar credencial substituída do Comzyra'); }
        }
      } catch (error) {
        await comzyraRequest('revoke_key',{access_key:exchanged.access_key}).catch(()=>{});
        return fail(error instanceof AuthError ? error.message : 'Não foi possível registrar a conexão.');
      }
      return redirectResponse(`https://www.cidadeexpress.com.br${INTEGRATIONS_PATH}?provider=comzyra&result=connected`);
    }

    if (req.method !== 'POST') return jsonResponse(req, { error: 'Método não permitido' }, 405);
    const ctx = await requireUser(req);
    if (ctx.role !== 'company') throw new AuthError('Acesso exclusivo para lojas', 403);
    const { data: company } = await ctx.supabase.from('companies').select('id,name,status').eq('owner_id', ctx.userId).maybeSingle();
    if (!company) throw new AuthError('Loja não encontrada', 404);
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || 'status');

    const db = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
    const getConnection = async () => {
      const { data, error } = await db.from('external_integration_connections')
        .select('*').eq('company_id',company.id).eq('provider','comzyra').neq('status','disconnected').maybeSingle();
      if (error) throw new AuthError('Não foi possível consultar a conexão Comzyra',503);
      return data;
    };
    const hasAccess = async (connection: Awaited<ReturnType<typeof getConnection>>) => {
      if (connection?.access_source !== 'comzyra_pro') return Boolean(await entitlementUntil(db,company.id));
      if (!connection.external_credential_ciphertext || !connection.external_credential_iv) return false;
      const key = await decrypt(connection.external_credential_ciphertext,connection.external_credential_iv);
      try {
        return (await comzyraRequest('pro_status',{access_key:key})).eligible === true;
      } catch (error) {
        if (error instanceof AuthError && error.status === 401) return false;
        throw error;
      }
    };

    if (action === 'connect_existing') {
      if(company.status!=='aprovado')throw new AuthError('A loja precisa estar aprovada para integrar o Comzyra',403);
      const state = random(32);
      const verifier = random(48);
      const challenge = await digest(verifier);
      const {error} = await db.from('external_integration_states').insert({
        company_id:company.id,user_id:ctx.userId,provider:'comzyra',authorization_mode:'comzyra_pro',
        state_hash:await digest(state),code_verifier:verifier,return_path:INTEGRATIONS_PATH,
        expires_at:new Date(Date.now()+15*60_000).toISOString(),
      });
      if (error) throw new AuthError('Não foi possível iniciar a autorização Comzyra',503);
      const destination = new URL('https://app.comzyra.com.br/integrar-cidade-express/');
      destination.hash = new URLSearchParams({state,challenge}).toString();
      return jsonResponse(req,{authorizationUrl:destination.toString()});
    }

    if (action === 'status') {
      const connection = await getConnection();
      const entitled = await hasAccess(connection);
      return jsonResponse(req, { providers: [{ id: 'comzyra', name: 'Comzyra', description: 'Catálogo, estoque, clientes, pedidos e logística.', connected: connection?.status === 'active', entitled, accessSource: connection?.access_source ?? null, connection: connection ? { id: connection.id, status: connection.status, accountName: connection.external_account_name, scopes: connection.scopes, connectedAt: connection.connected_at, lastCheckedAt: connection.last_checked_at, lastSyncAt: connection.last_sync_at, lastError: connection.last_error } : null }] });
    }

    if (action === 'panel_code') {
      const active=await getConnection();
      if(!await hasAccess(active))throw new AuthError('Integração Comzyra sem assinatura ou cortesia ativa',402);
      if(!active||active.status!=='active'||!active.external_account_id)throw new AuthError('Conecte sua loja ao Comzyra antes de acessar o painel',403);
      if(active.access_source!=='city_express')return jsonResponse(req,{authorizationUrl:'https://app.comzyra.com.br/',expiresInSeconds:null});
      const ticket='ces_'+random(32);
      const service=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
      const {error}=await service.from('comzyra_sso_tickets').insert({
        ticket_hash:await digest(ticket),company_id:company.id,owner_id:ctx.userId,
        expires_at:new Date(Date.now()+60000).toISOString()
      });
      if(error)throw new AuthError('Não foi possível autorizar o acesso ao catálogo',503);
      const destination='https://app.comzyra.com.br/entrar-cidade-express#ticket='+encodeURIComponent(ticket);
      return jsonResponse(req,{authorizationUrl:destination,expiresInSeconds:60});
    }

    if (action === 'connect') {
      const current=await getConnection();
      if(current&&current.access_source!=='city_express')throw new AuthError('Autorize a conta existente pelo Comzyra',409);
      const until=await entitlementUntil(ctx.supabase,company.id);
      if(!until)throw new AuthError('Assinatura ou cortesia Comzyra necessária',402);
      if(current?.status==='active'&&current.external_credential_ciphertext&&current.external_credential_iv) {
        return jsonResponse(req,{connected:true,alreadyConnected:true,authorizationUrl:'https://www.cidadeexpress.com.br/business/integrations?provider=comzyra&result=connected'});
      }
      // A identidade permanece no Cidade Express: ticket de uso único, expira após 60 segundos.
      const ticket='ces_'+random(32);
      const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
      const {error:ticketError}=await db.from('comzyra_sso_tickets').insert({
        ticket_hash:await digest(ticket),company_id:company.id,owner_id:ctx.userId,
        expires_at:new Date(Date.now()+60000).toISOString()
      });
      if(ticketError)throw new AuthError('Não foi possível autorizar a integração',503);
      const provision=await comzyraRequest('provision',{ticket});
      if(!provision.access_key||!provision.account?.id||!provision.key_id)throw new AuthError('O Comzyra não retornou os dados da conexão',502);
      const encrypted=await encrypt(provision.access_key);
      const connection={
        company_id:company.id,provider:'comzyra',status:'active',
        external_account_id:provision.account.id,external_account_name:provision.account.name,
        external_credential_ciphertext:encrypted.ciphertext,external_credential_iv:encrypted.iv,
        external_key_id:provision.key_id,scopes:provision.scopes||SCOPES,connected_by:ctx.userId,
        connected_at:new Date().toISOString(),disconnected_at:null,last_error:null,updated_at:new Date().toISOString()
      };
      const {data:existing,error:existingErr}=await db.from('external_integration_connections').select('id').eq('company_id',company.id).eq('provider','comzyra').neq('status','disconnected').maybeSingle();
      if(existingErr)throw new AuthError('Falha ao verificar conexão existente',503);
      const persisted=existing?await db.from('external_integration_connections').update(connection).eq('id',existing.id):await db.from('external_integration_connections').insert(connection);
      if(persisted.error){
        await comzyraRequest('revoke',{access_key:provision.access_key}).catch(()=>{});
        throw new AuthError('Falha ao registrar a conexão no Cidade Express',503);
      }
      return jsonResponse(req,{connected:true,autoProvisioned:true,accountName:provision.account.name,authorizationUrl:'https://www.cidadeexpress.com.br/business/integrations?provider=comzyra&result=connected'});
    }

    const connection = await getConnection();
    if (!connection) throw new AuthError('Comzyra não está conectado', 404);

    if (action === 'disconnect') {
      const apiKey = await decrypt(connection.external_credential_ciphertext, connection.external_credential_iv);
      await comzyraRequest(connection.access_source!=='city_express'?'revoke_key':'revoke', { access_key: apiKey });
      const {error:disconnectError} = await db.from('external_integration_connections').update({
        status: 'disconnected', disconnected_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        external_credential_ciphertext: null, external_credential_iv: null,
      }).eq('id', connection.id).eq('company_id', company.id);
      if(disconnectError)throw new AuthError('Não foi possível registrar a desconexão',503);
      return jsonResponse(req, { ok: true });
    }


    if (action === 'catalog_api' || action === 'operations_api' || action === 'sync_catalog') {
      if(!await hasAccess(connection)) throw new AuthError(connection.access_source==='comzyra_pro'?'Ative o plano Pro no Comzyra para liberar a integração.':'Benefício Comzyra expirado',402);
      if(!connection.external_credential_ciphertext || !connection.external_credential_iv || connection.status==='disconnected')
        throw new AuthError('Comzyra não está conectado',404);
      const partnerKey=await decrypt(connection.external_credential_ciphertext,connection.external_credential_iv);
      const remote=async (endpoint:string,method='GET',payload?:unknown,requestId?:string) => {
        if(typeof endpoint!=='string'||endpoint.length>400||!endpoint.startsWith('/')||endpoint.startsWith('//')||endpoint.includes('..')||endpoint.includes('\\')||/%2f|%5c|%00/i.test(endpoint)||endpoint.includes('#')) throw new AuthError('Caminho de API inválido',400);
        const base=COMZYRA_URL+'/functions/v1/partner-api';
        const url=new URL(base+endpoint);
        if(url.origin!==new URL(COMZYRA_URL).origin||!url.pathname.startsWith('/functions/v1/partner-api/'))throw new AuthError('Destino não autorizado',403);
        const headers:Record<string,string>={Authorization:'Bearer '+partnerKey,Accept:'application/json'};
        if(method!=='GET')headers['Content-Type']='application/json';
        if(requestId)headers['Idempotency-Key']=requestId;
        const response=await fetch(url.toString(),{method,headers,body:method==='GET'?undefined:JSON.stringify(payload??{}),signal:AbortSignal.timeout(15000)});
        const result=await response.json().catch(()=>({error:{message:'A API Comzyra não retornou JSON válido'}}));
        if(!response.ok)throw new AuthError(typeof result.error==='string'?result.error:result.error?.message||'Falha na API Comzyra',response.status);
        return result;
      };
      if(action==='catalog_api'||action==='operations_api'){
        const endpoint=String(body.endpoint||'');
        const method=String(body.method||'GET').toUpperCase();
        const catalogRoot=['/catalog/products','/catalog/categories','/catalog/addon-groups','/catalog/addon-items','/catalog/daily-menu'];
        const opsRoot=['/orders','/customers','/inventory','/deliveries'];
        const route=endpoint.split('?')[0];
        const allow=(action==='catalog_api'?catalogRoot:opsRoot).some(root=>route===root||route.startsWith(root+'/'));
        if(!allow)throw new AuthError('Rota não autorizada',403);
        if(!['GET','POST','PUT','PATCH','DELETE'].includes(method))throw new AuthError('Método não permitido',405);
        if(method==='GET'&&body.payload!==undefined&&body.payload!==null)throw new AuthError('GET não aceita corpo',400);
        if(method!=='GET'&&JSON.stringify(body.payload??{}).length>(/^\/catalog\/products\/[0-9a-f-]{36}\/image$/i.test(route)?900000:100000))throw new AuthError('Payload acima do limite',413);
        const idem=typeof body.requestId==='string'&&/^[a-z0-9_-]{12,100}$/i.test(body.requestId)?body.requestId:undefined;
        if(action==='operations_api'&&route==='/orders'&&method==='POST'&&!idem)throw new AuthError('Idempotency-Key obrigatório para pedidos',400);
        return jsonResponse(req,await remote(endpoint,method,body.payload,idem));
      }
      const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
      let next:string|null=null,created=0,updated=0,unchanged=0,failed=0,total=0;
      const errors:string[]=[];
      let truncated=false;
      for(let page=0;page<20;page++){
        const response=await remote('/catalog/products?limit=100'+(next?'&cursor='+encodeURIComponent(next):''));
        if(!Array.isArray(response.data))throw new AuthError('Catálogo Comzyra inválido',502);
        for(const p of response.data){
          total++;
          try{
            const externalId=String(p.id||'');
            const name=String(p.nome||'').trim(),price=Number(p.preco);
            if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(externalId)||!name||!Number.isFinite(price)||price<0)throw new Error('Produto sem ID, nome ou preço válido');
            const stock=Number(p.estoque_atual);
            const item={company_id:company.id,name:name.slice(0,200),price,description:p.descricao?String(p.descricao).slice(0,2000):null,stock:Number.isFinite(stock)?Math.max(0,Math.trunc(stock)):0,is_available:p.ativo!==false,category:p.categorias?.nome?String(p.categorias.nome).slice(0,120):null};
            // Captura complementos reais, acompanhamentos e regra de marmitas para o marketplace.
            const optionPayload=await remote('/catalog/products/'+externalId+'/options');
            const optionGroups=Array.isArray(optionPayload?.data?.groups)?optionPayload.data.groups:[];
            const meal=optionPayload?.data?.meal||{};
            const normalizedAddons=optionGroups.flatMap((g:any)=>(Array.isArray(g.items)?g.items:[]).map((a:any)=>({
              id:String(a.id),name:String(a.nome||'').slice(0,150),price:Number(a.preco||0),
              available:a.ativo!==false,groupId:String(g.id),groupName:String(g.nome||'').slice(0,100),
              groupType:String(g.tipo||'opcional')
            }))).filter((a:any)=>/^[0-9a-f-]{36}$/i.test(a.id)&&a.name&&Number.isFinite(a.price)&&a.price>=0);
            const image=typeof p.imagem_url==='string'&&/^https:\/\//i.test(p.imagem_url)?p.imagem_url:null;
            const mixIds=normalizedAddons.filter((a:any)=>a.groupId===meal.mix_group_id).map((a:any)=>a.id);
            const imageMeta={
              provider:'comzyra',version:3,source_product_id:externalId,
              upsell_category:typeof p.upsell_category==='string'?p.upsell_category:null,
              meal:meal.enabled?{enabled:true,size:meal.size,required_mixtures:Number(meal.required_mixtures||0),external_mixture_ids:mixIds,mix_group_id:meal.mix_group_id}:null,
              groups:optionGroups.map((g:any)=>({id:g.id,name:g.nome,type:g.tipo,minimum:Number(g.min_qtd||0),maximum:Number(g.max_qtd||1)}))
            };
            Object.assign(item,{image,images:image?[image]:[],image_meta:imageMeta});
            const hash=await digest(JSON.stringify({item,addons:normalizedAddons}));

            const {data:link,error:linkErr}=await db.from('comzyra_product_links').select('id,city_product_id,source_hash').eq('company_id',company.id).eq('external_product_id',externalId).maybeSingle();
            if(linkErr)throw linkErr;
            if(link?.source_hash===hash){unchanged++;continue;}
            if(link){
              const {data:saved,error:saveErr}=await db.from('products').update(item).eq('id',link.city_product_id).eq('company_id',company.id).select('id').maybeSingle();
              if(saveErr||!saved)throw saveErr||new Error('Produto vinculado não encontrado');
              const {error:syncErr}=await db.from('comzyra_product_links').update({source_hash:hash,last_synced_at:new Date().toISOString()}).eq('id',link.id);
              if(syncErr)throw syncErr;
              updated++;
            }else{
              const {data:saved,error:saveErr}=await db.from('products').insert(item).select('id').single();
              if(saveErr||!saved)throw saveErr||new Error('Falha ao cadastrar produto');
              const {error:syncErr}=await db.from('comzyra_product_links').insert({company_id:company.id,external_product_id:externalId,city_product_id:saved.id,source_hash:hash});
              if(syncErr){await db.from('products').delete().eq('company_id',company.id).eq('id',saved.id);throw syncErr;}
              created++;
            }
            // Vincula cada adicional ao item exato da loja, sem tocar nos adicionais cadastrados manualmente.
            const {data:productLink}=await db.from('comzyra_product_links').select('city_product_id').eq('company_id',company.id).eq('external_product_id',externalId).maybeSingle();
            if(!productLink)throw new Error('Produto sem vínculo para importar complementos');
            const {data:existingAddons,error:existingAddonErr}=await db.from('comzyra_addon_links').select('id,external_addon_id,city_addon_id').eq('company_id',company.id).eq('product_id',productLink.city_product_id);
            if(existingAddonErr)throw existingAddonErr;
            for(let k=0;k<normalizedAddons.length;k++){
              const a=normalizedAddons[k];
              const oldLink=(existingAddons||[]).find((x:any)=>x.external_addon_id===a.id);
              const record={product_id:productLink.city_product_id,name:a.name,price:a.price,is_available:a.available,position:k};
              if(oldLink){
                const {error:updErr}=await db.from('product_addons').update(record).eq('id',oldLink.city_addon_id).eq('product_id',productLink.city_product_id);
                if(updErr)throw updErr;
              }else{
                const {data:saved,error:addErr}=await db.from('product_addons').insert(record).select('id').single();
                if(addErr||!saved)throw addErr||new Error('Falha ao cadastrar complemento');
                const {error:linkErr}=await db.from('comzyra_addon_links').insert({company_id:company.id,product_id:productLink.city_product_id,external_addon_id:a.id,city_addon_id:saved.id});
                if(linkErr)throw linkErr;
              }
            }
            // Preserva a associação de todas as escolhas a seus grupos: misturas, saladas,
            // acompanhamentos e adicionais. As regras do checkout dependem desses IDs locais.
            const {data:mappedLinks,error:mappingError}=await db.from('comzyra_addon_links')
              .select('external_addon_id,city_addon_id').eq('company_id',company.id).eq('product_id',productLink.city_product_id);
            if(mappingError)throw mappingError;
            const idMap=new Map((mappedLinks||[]).map((x:any)=>[x.external_addon_id,x.city_addon_id]));
            const mappedGroups=optionGroups.map((g:any)=>({
              id:String(g.id),name:String(g.nome||''),type:String(g.tipo||'opcional'),
              minimum:Number(g.min_qtd||0),maximum:Number(g.max_qtd||1),
              addon_ids:normalizedAddons.filter((a:any)=>a.groupId===g.id)
                .map((a:any)=>idMap.get(a.id)).filter(Boolean),
            }));
            const mealMeta=meal.enabled?{...imageMeta.meal,
              addon_ids:mixIds.map((id:string)=>idMap.get(id)).filter(Boolean)}:null;
            const {error:metadataError}=await db.from('products')
              .update({image_meta:{...imageMeta,groups:mappedGroups,meal:mealMeta}})
              .eq('id',productLink.city_product_id).eq('company_id',company.id);
            if(metadataError)throw metadataError;
            for(const oldLink of (existingAddons||[])){
              if(!normalizedAddons.some((a:any)=>a.id===oldLink.external_addon_id)){
                await db.from('product_addons').update({is_available:false}).eq('id',oldLink.city_addon_id).eq('product_id',productLink.city_product_id);
              }
            }
          }catch(e){
            failed++;
            if(errors.length<15)errors.push('Produto '+String(p.id||'?').slice(0,36)+': '+(e instanceof Error?e.message:'falha'));
          }
        }
        next=typeof response.next_cursor==='string'?response.next_cursor:null;
        if(!next)break;
        if(page===19)truncated=true;
      }
      if(truncated)errors.push('Sincronização limitada a 2.000 itens por execução.');
      const {error:stampError}=await db.from('external_integration_connections').update({last_sync_at:new Date().toISOString(),last_error:failed?errors.join('; ').slice(0,1000):null,updated_at:new Date().toISOString()}).eq('id',connection.id).eq('company_id',company.id);
      if(stampError)console.error('integration-hub sync timestamp failed');
      return jsonResponse(req,{created,updated,unchanged,failed,total,errors,note:'Sincronização incremental Comzyra → Cidade Express'});
    }

    if (action === 'test' || action === 'catalog_preview') {
      if(!await hasAccess(connection)) throw new AuthError(connection.access_source==='comzyra_pro'?'Ative o plano Pro no Comzyra para liberar a integração.':'Benefício Comzyra expirado',402);
      const apiKey = await decrypt(connection.external_credential_ciphertext, connection.external_credential_iv);
      const endpoint = action === 'test' ? '/catalog/products?limit=1' : '/catalog/products?limit=20';
      const response = await fetch(`${COMZYRA_URL}/functions/v1/partner-api${endpoint}`, {
        headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000),
      });
      const result = await response.json().catch(() => ({}));
      const now = new Date().toISOString();
      await ctx.supabase.from('external_integration_connections').update({
        status: response.ok ? 'active' : 'error', last_checked_at: now,
        last_error: response.ok ? null : (result?.error?.message || result?.error || 'Falha na API Comzyra'), updated_at: now,
      }).eq('id', connection.id).eq('company_id', company.id);
      if (!response.ok) throw new AuthError(result?.error?.message || 'Falha ao consultar o Comzyra', response.status);
      return jsonResponse(req, action === 'test' ? { ok: true, productCount: result.data?.length || 0 } : { products: result.data || [], nextCursor: result.next_cursor || null });
    }

    throw new AuthError('Ação desconhecida', 400);
  } catch (error) {
    const status = error instanceof AuthError ? error.status : 500;
    const message = error instanceof Error ? error.message : 'Erro interno';
    console.error('integration-hub', { status, message });
    if (isCallback) return redirectResponse(`https://www.cidadeexpress.com.br/business/integrations?provider=comzyra&result=error&message=${encodeURIComponent(message)}`);
    return jsonResponse(req, { error: message }, status);
  }
});
