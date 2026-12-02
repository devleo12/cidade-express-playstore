
import { AuthError, requireUser, serviceClient } from '../_shared/auth.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { extendComzyraEntitlement, revokeComzyraConnection } from '../_shared/comzyra-revoke.ts';
const PRICE_CENTS=6300;
const MP_URL='https://api.mercadopago.com';
const BACK_URL='https://www.cidadeexpress.com.br/business/integrations?subscription=return';
function token(){const v=Deno.env.get('CE_MP_ADS_ACCESS_TOKEN');if(!v)throw new AuthError('Mercado Pago não configurado',503);return v;}
async function mp(path:string,init:RequestInit={}) {
 const response=await fetch(MP_URL+path,{...init,headers:{Authorization:'Bearer '+token(),'Content-Type':'application/json',...(init.headers||{})},signal:AbortSignal.timeout(12000)});
 const body=await response.json().catch(()=>({}));
 if(!response.ok){console.error('COMZYRA_MP',{path,status:response.status});throw new AuthError('Falha ao consultar assinatura no Mercado Pago',502);}
 return body;
}
function addMonth(v:string){const d=new Date(v),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));return d.toISOString();}
async function promo(db:any,companyId:string){
 const now=new Date().toISOString();
 const {data,error}=await db.from('comzyra_api_promotional_grants').select('expires_at').eq('company_id',companyId).is('revoked_at',null).lte('starts_at',now).gt('expires_at',now).order('expires_at',{ascending:false}).limit(1).maybeSingle();
 if(error)throw new AuthError('Não foi possível consultar a cortesia',503);
 return data?.expires_at||null;
}
function paidEnd(row:any){return row?.status==='authorized'&&row?.last_payment_status==='approved'&&row?.paid_through&&Date.parse(row.paid_through)>Date.now()?String(row.paid_through):null;}
function present(row:any,grant:string|null){
 const paid=paidEnd(row);
 const until=paid&&grant?(Date.parse(paid)>Date.parse(grant)?paid:grant):paid||grant;
 return {amountCents:PRICE_CENTS,currency:'BRL',interval:'month',status:grant&&!paid?'authorized':row?.status||'not_subscribed',entitled:!!until,checkoutUrl:row?.checkout_url||null,paidThrough:until,complimentary:!!grant};
}
async function reconcile(db:any,row:any){
 if(!row?.mp_preapproval_id)return row;
 const remote=await mp('/preapproval/'+encodeURIComponent(row.mp_preapproval_id));
 if(String(remote.external_reference||'')!==row.id)throw new AuthError('Assinatura não pertence a esta loja',409);
 if(remote.auto_recurring?.currency_id!=='BRL'||Math.round(Number(remote.auto_recurring?.transaction_amount)*100)!==PRICE_CENTS)throw new AuthError('Valor de assinatura divergente',409);
 const search=await mp('/authorized_payments/search?preapproval_id='+encodeURIComponent(row.mp_preapproval_id)+'&sort=date_created&criteria=desc&limit=20');
 const invoices=Array.isArray(search.results)?search.results:[];
 const approved=invoices.find((x:any)=>x?.payment?.status==='approved'&&x?.payment?.status_detail==='accredited'&&x.currency_id==='BRL'&&Math.round(Number(x.transaction_amount)*100)===PRICE_CENTS);
 const providerStatus=String(remote.status||'pending');
 const paymentAt=approved?String(approved.debit_date||approved.last_modified||approved.date_created):null;
 const paidThrough=approved?(remote.next_payment_date&&Date.parse(remote.next_payment_date)>Date.parse(paymentAt!)?remote.next_payment_date:addMonth(paymentAt!)):row.paid_through;
 const state=['authorized','paused','cancelled'].includes(providerStatus)?providerStatus:'pending';
 const status=state==='authorized'&&(!paidThrough||Date.parse(paidThrough)<=Date.now())?'past_due':state;
 const updates:any={status,checkout_url:remote.init_point||row.checkout_url,paid_through:paidThrough||null,next_payment_at:remote.next_payment_date||null,cancelled_at:state==='cancelled'?new Date().toISOString():null,provider_payload:{subscriptionStatus:providerStatus,invoiceStatus:invoices[0]?.payment?.status||null,synchronizedAt:new Date().toISOString()},updated_at:new Date().toISOString()};
 if(approved){updates.last_authorized_payment_id=String(approved.id);updates.last_payment_status='approved';updates.last_payment_at=paymentAt;}
 const {data,error}=await db.from('comzyra_api_subscriptions').update(updates).eq('id',row.id).select('*').single();
 if(error)throw error;
 if(status==='authorized'&&approved&&paidThrough)await extendComzyraEntitlement(db,row.company_id,paidThrough);
 return data;
}
async function requireApiCheckoutEligibility(db:any, companyId:string, ownerId:string) {
 const raw=crypto.getRandomValues(new Uint8Array(32));
 const base64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
 const ticket='cep_'+base64(raw);
 const hash=base64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ticket))));
 const {error}=await db.from('comzyra_sso_tickets').insert({
  ticket_hash:hash,company_id:companyId,owner_id:ownerId,expires_at:new Date(Date.now()+60_000).toISOString()
 });
 if(error)throw new AuthError('Não foi possível verificar a conta existente',503);
 const base=(Deno.env.get('COMZYRA_SUPABASE_URL')||'https://tbdkzsjvgaaztjojklux.supabase.co').replace(/\/$/,'');
 const response=await fetch(`${base}/functions/v1/cidade-express-oauth`,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'checkout_eligibility',ticket}),
  signal:AbortSignal.timeout(15_000),
 });
 if(!response.ok)throw new AuthError('Não foi possível verificar o plano no Comzyra. Tente novamente.',503);
 const {plan}=await response.json();
 if(plan==='pro')throw new AuthError('Você já tem Pro ativo no Comzyra. Vincule a conta existente para usar a API.',409);
 if(plan==='business')throw new AuthError('Sua conta Comzyra usa o Business. Atualize para o Pro no Comzyra.',409);
 if(plan==='unverified')throw new AuthError('Confirme o e-mail da conta do Cidade Express antes de contratar o módulo API.',403);
 if(plan!=='no_plan')throw new AuthError('Não foi possível verificar o plano no Comzyra.',503);
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return preflight(req);
 try{
  if(req.method!=='POST')throw new AuthError('Método não permitido',405);
  const ctx=await requireUser(req);
  if(ctx.role!=='company')throw new AuthError('Acesso restrito à loja',403);
  const {data:company}=await ctx.supabase.from('companies').select('id').eq('owner_id',ctx.userId).maybeSingle();
  if(!company)throw new AuthError('Loja não encontrada',404);
  const db=serviceClient();
  const {data:record,error:readError}=await db.from('comzyra_api_subscriptions').select('*').eq('company_id',company.id).maybeSingle();
  if(readError)throw readError;
  const grant=await promo(db,company.id);
  const body=await req.json().catch(()=>({}));
  const action=String(body.action||'status');
  if(action==='status')return jsonResponse(req,{subscription:present(record,grant)});
  if(action==='refresh')return jsonResponse(req,{subscription:present(record?await reconcile(db,record):null,grant)});
  if(action==='checkout'){
   if(present(record,grant).entitled)return jsonResponse(req,{subscription:present(record,grant),alreadyActive:true});
   if(record?.status!=='cancelled'&&record?.mp_preapproval_id&&record.checkout_url)return jsonResponse(req,{subscription:present(record,grant),checkoutUrl:record.checkout_url});
   if(!ctx.email)throw new AuthError('E-mail válido é obrigatório',400);
   let row=record;
   if(!row){const created=await db.from('comzyra_api_subscriptions').insert({company_id:company.id}).select('*').single();if(created.error)throw created.error;row=created.data;}
   else if(row.status==='cancelled'){const upd=await db.from('comzyra_api_subscriptions').update({checkout_attempt_id:crypto.randomUUID(),status:'pending',checkout_url:null,mp_preapproval_id:null,cancelled_at:null,updated_at:new Date().toISOString()}).eq('id',row.id).select('*').single();if(upd.error)throw upd.error;row=upd.data;}
   const remote=await mp('/preapproval',{method:'POST',headers:{'X-Idempotency-Key':row.checkout_attempt_id},body:JSON.stringify({reason:'Módulo API Comzyra · Cidade Express',external_reference:row.id,payer_email:ctx.email,auto_recurring:{frequency:1,frequency_type:'months',transaction_amount:63,currency_id:'BRL'},back_url:BACK_URL,status:'pending'})});
   if(!remote.id||!remote.init_point)throw new AuthError('Checkout não retornado pelo Mercado Pago',502);
   const saved=await db.from('comzyra_api_subscriptions').update({mp_preapproval_id:String(remote.id),checkout_url:String(remote.init_point),status:'pending',cancelled_at:null,provider_payload:{subscriptionStatus:remote.status||'pending'},updated_at:new Date().toISOString()}).eq('id',row.id).select('*').single();
   if(saved.error)throw saved.error;
   return jsonResponse(req,{checkoutUrl:remote.init_point,subscription:present(saved.data,grant)});
  }
  if(action==='cancel'){
   if(!record?.mp_preapproval_id)throw new AuthError('Nenhuma assinatura paga encontrada para cancelar. A cortesia é gerenciada pelo administrador.',404);
   await mp('/preapproval/'+encodeURIComponent(record.mp_preapproval_id),{method:'PUT',body:JSON.stringify({status:'cancelled'})});
   if(!grant)await revokeComzyraConnection(db,company.id,'Assinatura paga cancelada');
   const saved=await db.from('comzyra_api_subscriptions').update({status:'cancelled',cancelled_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',record.id).select('*').single();if(saved.error)throw saved.error;
   return jsonResponse(req,{subscription:present(saved.data,grant)});
  }
  throw new AuthError('Ação desconhecida',400);
 }catch(e){const status=e instanceof AuthError?e.status:500;const message=e instanceof Error?e.message:'Erro interno';console.error('comzyra-subscription',{status,message});return jsonResponse(req,{error:message},status);}
});
