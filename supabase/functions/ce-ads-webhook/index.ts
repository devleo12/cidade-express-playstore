import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const json=(v:unknown,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{'content-type':'application/json','cache-control':'no-store'}});
const hex=async(secret:string,msg:string)=>{const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return [...new Uint8Array(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(msg)))].map(x=>x.toString(16).padStart(2,'0')).join('')};
const equal=(a:string,b:string)=>{if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0};
Deno.serve(async req=>{
 if(req.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
 const secret=Deno.env.get('CE_MP_ADS_WEBHOOK_SECRET'),token=Deno.env.get('CE_MP_ADS_ACCESS_TOKEN');if(!secret||!token)return json({error:'NOT_CONFIGURED'},503);
 const u=new URL(req.url);let body:any;try{body=await req.json()}catch{return json({error:'BAD_BODY'},400)}
 const topic=String(body?.type||u.searchParams.get('type')||'');
 if(topic==='subscription_preapproval'||topic==='subscription_authorized_payment'){
  const target=new URL(`${Deno.env.get('SUPABASE_URL')}/functions/v1/comzyra-subscription-webhook`);u.searchParams.forEach((value,key)=>target.searchParams.set(key,value));
  return fetch(target,{method:'POST',headers:{'content-type':'application/json','x-request-id':req.headers.get('x-request-id')||'','x-signature':req.headers.get('x-signature')||''},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 }
 const id=String(u.searchParams.get('data.id')||body?.data?.id||'');const requestId=req.headers.get('x-request-id')||'';
 const pairs=Object.fromEntries((req.headers.get('x-signature')||'').split(',').map(p=>p.trim().split('=')));const ts=pairs.ts||'',sig=pairs.v1||'';
 if(!/^ORD[A-Z0-9]+$/i.test(id)||!requestId||!/^\d{10,16}$/.test(ts)||!sig)return json({error:'BAD_SIGNATURE'},401);
 const manifest=`id:${id.toLowerCase()};request-id:${requestId};ts:${ts};`;
 const stamp=Number(ts);if(Math.abs(Date.now()-(stamp<1e11?stamp*1000:stamp))>600000)return json({error:'STALE_SIGNATURE'},401);
 if(!equal(await hex(secret,manifest),sig.toLowerCase()))return json({error:'INVALID_SIGNATURE'},401);
 if(body?.type!=='order'&&u.searchParams.get('type')!=='order')return json({ok:true,ignored:true});
 const mpResponse=await fetch('https://api.mercadopago.com/v1/orders/'+encodeURIComponent(id),{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});
 if(!mpResponse.ok)return json({error:'ORDER_LOOKUP_FAILED'},503);const mp=await mpResponse.json();
 if(String(mp.id)!==id)return json({error:'ORDER_ID_MISMATCH'},409);
 const ref=String(mp.external_reference||'');if(!/^[a-f0-9-]{36}$/i.test(ref))return json({ok:true,ignored:true});
 const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 const {data:topup,error:readErr}=await db.from('ce_ads_topups').select('id,amount_cents,mp_preference_id,credited_at').eq('id',ref).maybeSingle();if(readErr||!topup)return json({ok:true,ignored:true});
 if(topup.mp_preference_id!==id)return json({error:'UNMATCHED_ORDER'},409);
 if(mp.currency!=='BRL'||Math.round(Number(mp.total_amount)*100)!==Number(topup.amount_cents))return json({error:'AMOUNT_MISMATCH'},409);
 const s=String(mp.status),detail=String(mp.status_detail||'');
 if(s==='processed'&&detail==='accredited'){
  if(Math.round(Number(mp.total_paid_amount)*100)!==Number(topup.amount_cents))return json({error:'PAID_AMOUNT_MISMATCH'},409);
  const {data:ok,error}=await db.rpc('ce_ads_credit_payment',{p_topup:ref,p_mp_payment:id,p_amount_cents:topup.amount_cents});if(error||!ok){console.error('CREDIT_FAILED',error?.message);return json({error:'CREDIT_FAILED'},503)};return json({ok:true,credited:true});
 }
 if(s==='refunded'||s==='canceled'||s==='failed'){
  if(topup.credited_at){console.error('ADS_REFUND_REQUIRES_RECONCILIATION',{topupId:ref,status:s});return json({ok:true,manual_reconciliation:true});}
  await db.from('ce_ads_topups').update({status:s==='refunded'?'refunded':s==='canceled'?'cancelled':'rejected'}).eq('id',ref).is('credited_at',null);
 }
 return json({ok:true,credited:false,status:s});
});
