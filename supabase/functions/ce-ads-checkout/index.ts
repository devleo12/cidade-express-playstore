import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const json=(v:unknown,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{'content-type':'application/json','access-control-allow-origin':'https://www.cidadeexpress.com.br','access-control-allow-headers':'authorization,apikey,content-type','cache-control':'no-store'}});
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return json({ok:true});if(req.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
 try{
 const url=Deno.env.get('SUPABASE_URL')!,svc=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!,token=Deno.env.get('CE_MP_ADS_ACCESS_TOKEN');
 if(!url||!svc||!anon||!token)return json({error:'MERCADO_PAGO_NOT_CONFIGURED'},503);
 const authorization=req.headers.get('Authorization')||'';if(!authorization.startsWith('Bearer '))return json({error:'UNAUTHENTICATED'},401);
 const authDb=createClient(url,anon,{global:{headers:{Authorization:authorization}}});const {data:{user},error:authError}=await authDb.auth.getUser();if(!user||authError)return json({error:'UNAUTHENTICATED'},401);
 const {companyId,amount}=await req.json();if(typeof companyId!=='string'||!Number.isSafeInteger(amount)||amount<1000||amount>500000000)return json({error:'INVALID_AMOUNT'},400);
 const db=createClient(url,svc,{auth:{persistSession:false}});const {data:company}=await db.from('companies').select('id').eq('id',companyId).eq('owner_id',user.id).maybeSingle();if(!company)return json({error:'NOT_OWNER'},403);
 const {data:topup,error:insertError}=await db.from('ce_ads_topups').insert({company_id:companyId,amount_cents:amount}).select('id').single();if(insertError||!topup)return json({error:'TOPUP_FAILED'},503);
 const money=(amount/100).toFixed(2),back='https://www.cidadeexpress.com.br/business/ads';
 const order={type:'online',processing_mode:'manual',capture_mode:'automatic_async',total_amount:money,external_reference:topup.id,description:'Recarga de publicidade Cidade Express Ads',items:[{title:'Créditos de publicidade Cidade Express',unit_price:money,quantity:1}],config:{online:{success_url:back,failure_url:back,pending_url:back,auto_return:'approved'}}};
 const res=await fetch('https://api.mercadopago.com/v1/orders',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','X-Idempotency-Key':topup.id},body:JSON.stringify(order),signal:AbortSignal.timeout(12000)});
 const mp=await res.json().catch(()=>({}));if(!res.ok||typeof mp.checkout_url!=='string'||!mp.id){console.error('MP_ORDERS_CREATE_FAILED',{status:res.status});return json({error:'MP_ORDER_FAILED'},502)};
 await db.from('ce_ads_topups').update({mp_preference_id:String(mp.id),checkout_url:String(mp.checkout_url)}).eq('id',topup.id);
 return json({checkoutUrl:mp.checkout_url,topupId:topup.id,paymentProvider:'mercadopago_orders'});
 }catch(e){console.error('ADS_CHECKOUT',String(e));return json({error:'CHECKOUT_ERROR'},500)}
});
