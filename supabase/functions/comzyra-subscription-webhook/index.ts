import { serviceClient } from '../_shared/auth.ts';
import { extendComzyraEntitlement, revokeComzyraConnection } from '../_shared/comzyra-revoke.ts';

const PRICE_CENTS = 6300;
const json = (value:unknown, status=200) => new Response(JSON.stringify(value), { status, headers:{ 'content-type':'application/json', 'cache-control':'no-store' } });
const equal = (a:string,b:string) => { if (a.length !== b.length) return false; let diff=0; for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i); return diff===0; };
const hmac = async(secret:string,value:string) => { const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']); return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join(''); };
const addMonth = (value:string) => { const d=new Date(value),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1);d.setUTCDate(Math.min(day,new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()));return d.toISOString(); };

async function mp(path:string) {
  const token=Deno.env.get('CE_MP_ADS_ACCESS_TOKEN');
  if(!token) throw new Error('CE_MP_ADS_ACCESS_TOKEN ausente');
  const response=await fetch(`https://api.mercadopago.com${path}`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(12_000)});
  if(!response.ok) throw new Error(`Mercado Pago retornou ${response.status}`);
  return response.json();
}

Deno.serve(async(req) => {
  if(req.method!=='POST') return json({error:'METHOD_NOT_ALLOWED'},405);
  try {
    const secret=Deno.env.get('CE_MP_ADS_WEBHOOK_SECRET');
    if(!secret) return json({error:'NOT_CONFIGURED'},503);
    const url=new URL(req.url), body=await req.json().catch(()=>({}));
    const id=String(url.searchParams.get('data.id')||body?.data?.id||'');
    const requestId=req.headers.get('x-request-id')||'';
    const signature=Object.fromEntries((req.headers.get('x-signature')||'').split(',').map(part=>part.trim().split('=')));
    const ts=signature.ts||'', expected=signature.v1||'';
    if(!/^[a-z0-9-]{1,100}$/i.test(id)||!requestId||!/^\d{10,16}$/.test(ts)||!/^[a-f0-9]{64}$/i.test(expected)) return json({error:'BAD_SIGNATURE'},401);
    const stamp=Number(ts);if(Math.abs(Date.now()-(stamp<1e11?stamp*1000:stamp))>600_000)return json({error:'STALE_SIGNATURE'},401);
    const manifest=`id:${id.toLowerCase()};request-id:${requestId};ts:${ts};`;
    if(!equal(await hmac(secret,manifest),expected.toLowerCase()))return json({error:'INVALID_SIGNATURE'},401);
    const topic=String(body?.type||url.searchParams.get('type')||'');
    if(!['subscription_preapproval','subscription_authorized_payment'].includes(topic))return json({ok:true,ignored:true});

    let invoice:any=null, preapproval:any;
    if(topic==='subscription_authorized_payment') {
      invoice=await mp(`/authorized_payments/${encodeURIComponent(id)}`);
      preapproval=await mp(`/preapproval/${encodeURIComponent(String(invoice.preapproval_id||''))}`);
    } else preapproval=await mp(`/preapproval/${encodeURIComponent(id)}`);
    const db=serviceClient();
    const reference=String(preapproval.external_reference||invoice?.external_reference||'');
    if(!/^[a-f0-9-]{36}$/i.test(reference))return json({ok:true,ignored:true});
    const {data:row,error:rowError}=await db.from('comzyra_api_subscriptions').select('*').eq('id',reference).maybeSingle();
    if(rowError)throw rowError;
    if(!row||row.mp_preapproval_id!==String(preapproval.id))return json({ok:true,ignored:true});
    if(preapproval.auto_recurring?.currency_id!=='BRL'||Math.round(Number(preapproval.auto_recurring?.transaction_amount)*100)!==PRICE_CENTS)return json({error:'AMOUNT_MISMATCH'},409);
    const isApproved=(item:any)=>item?.payment?.status==='approved'&&item?.payment?.status_detail==='accredited'&&item.currency_id==='BRL'&&Math.round(Number(item.transaction_amount)*100)===PRICE_CENTS;
    if(!isApproved(invoice)) {
      const found=await mp(`/authorized_payments/search?preapproval_id=${encodeURIComponent(row.mp_preapproval_id)}&sort=date_created&criteria=desc&limit=20`);
      invoice=(Array.isArray(found.results)?found.results:[]).find(isApproved)||null;
    }
    const paymentAt=isApproved(invoice)?String(invoice.debit_date||invoice.last_modified||invoice.date_created):'';
    const approved=Number.isFinite(Date.parse(paymentAt))&&
      (!row.last_payment_at||Date.parse(paymentAt)>=Date.parse(row.last_payment_at));
    const candidate=approved?(preapproval.next_payment_date&&Date.parse(preapproval.next_payment_date)>Date.parse(paymentAt)?preapproval.next_payment_date:addMonth(paymentAt)):null;
    const paidThrough=candidate&&(!row.paid_through||Date.parse(candidate)>Date.parse(row.paid_through))?candidate:row.paid_through;
    const providerStatus=String(preapproval.status||'pending');
    let status=['authorized','paused','cancelled'].includes(providerStatus)?providerStatus:'pending';
    if(status==='authorized'&&(!paidThrough||Date.parse(paidThrough)<=Date.now()))status='past_due';
    const update:any={status,checkout_url:preapproval.init_point||row.checkout_url,next_payment_at:preapproval.next_payment_date||null,paid_through:paidThrough||null,cancelled_at:status==='cancelled'?new Date().toISOString():null,provider_payload:{subscriptionStatus:providerStatus,invoiceStatus:invoice?.payment?.status||invoice?.status||null,synchronizedAt:new Date().toISOString()},updated_at:new Date().toISOString()};
    if(approved){update.last_authorized_payment_id=String(invoice.id);update.last_payment_status='approved';update.last_payment_at=paymentAt;}
    const {error}=await db.from('comzyra_api_subscriptions').update(update).eq('id',row.id);
    if(error)throw error;
    if(status==='authorized'&&approved&&paidThrough)await extendComzyraEntitlement(db,row.company_id,paidThrough);
    if(['paused','past_due','cancelled'].includes(status)) {
      const now=new Date().toISOString();
      const {data:grant,error:grantError}=await db.from('comzyra_api_promotional_grants').select('id')
        .eq('company_id',row.company_id).is('revoked_at',null).lte('starts_at',now).gt('expires_at',now).limit(1).maybeSingle();
      if(grantError)throw grantError;
      if(!grant)await revokeComzyraConnection(db,row.company_id,`Assinatura Comzyra API: ${status}`);
    }
    return json({ok:true,entitled:status==='authorized'&&approved&&Date.parse(paidThrough)>Date.now()});
  }catch(error){console.error('comzyra-subscription-webhook',error instanceof Error?error.message:String(error));return json({error:'WEBHOOK_PROCESSING_FAILED'},503);}
});
