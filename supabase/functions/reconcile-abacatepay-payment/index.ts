import {serve} from 'https://deno.land/std@0.190.0/http/server.ts';
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const cors={'Access-Control-Allow-Origin':'https://www.cidadeexpress.com.br','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:cors});
serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply({error:'Método inválido'},405);
 try{
  const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!token)return reply({error:'Faça login'},401);
  const db=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}});
  const {data:{user},error:authErr}=await db.auth.getUser(token);
  if(authErr||!user)return reply({error:'Sessão inválida'},401);
  const {orderId}=await req.json().catch(()=>({}));
  if(typeof orderId!=='string'||!/^[0-9a-f-]{36}$/i.test(orderId))return reply({error:'Pedido inválido'},400);
  const {data:order}=await db.from('orders').select('id,client_id,payment_status').eq('id',orderId).maybeSingle();
  if(!order||order.client_id!==user.id)return reply({error:'Pedido não encontrado'},404);
  const {data:payment}=await db.from('payments').select('id,gateway,gateway_payment_id,status,amount,payment_method,provider_environment').eq('order_id',orderId).maybeSingle();
  if(!payment)return reply({error:'Pagamento não encontrado'},404);
  if(payment.gateway!=='abacatepay')return reply({error:'Este pedido pertence a outro processador. Consulte o histórico de pagamentos.'},409);
  if(order.payment_status==='paid'&&payment.status==='confirmed')return reply({status:'confirmed'});
  const key=Deno.env.get('ABACATEPAY_API_KEY');
  if(!key)return reply({error:'Gateway não configurado'},503);
  const remote=await fetch('https://api.abacatepay.com/v2/transparents/check?id='+encodeURIComponent(payment.gateway_payment_id),{headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(10000)});
  const obj=await remote.json().catch(()=>({}));
  if(!remote.ok||obj.success!==true)return reply({error:'Não foi possível consultar o provedor'},503);
  // Confirmação independente do webhook: apenas depois de consulta autenticada
  // à API e conferência do ID, pedido, ambiente e valor na mesma transação SQL.
  const verified=obj.data||{};
  if(verified.status!=='PAID')return reply({status:payment.status,providerStatus:verified.status||null});
  if(String(payment.payment_method||'').toUpperCase()!=='PIX')return reply({status:'awaiting_webhook',providerStatus:verified.status||null});
  if(payment.provider_environment!=='production')return reply({error:'Ambiente inválido'},409);
  const expectedCents=Math.round(Number(payment.amount)*100);
  let authenticatedDetails=false;
  try{
    const detailsResponse=await fetch('https://api.abacatepay.com/v2/transparents/get?id='+encodeURIComponent(payment.gateway_payment_id),{
      headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(10000)});
    const detailsBody=await detailsResponse.json().catch(()=>({}));
    const d=detailsBody.data?.transparent||detailsBody.data||{};
    authenticatedDetails=detailsResponse.ok&&detailsBody.success===true&&d.id===payment.gateway_payment_id&&
      Number.isSafeInteger(Number(d.amount))&&Number(d.amount)===expectedCents&&d.externalId===orderId&&
      d.status==='PAID'&&d.devMode===false;
  }catch{/* Do not confirm on failed provider query. */}
  if(!authenticatedDetails){
    const {data:events,error:eventError}=await db.from('provider_webhook_events').select('payload')
      .eq('provider','abacatepay').eq('environment','production').eq('resource_id',payment.gateway_payment_id)
      .eq('event_type','transparent.completed').in('status',['FAILED','DONE']).limit(10);
    if(eventError)return reply({error:'Falha na consulta dos eventos assinados'},503);
    authenticatedDetails=(events||[]).some((event:any)=>{
      const e=event.payload||{},d=e.data?.transparent||{};
      return e.devMode===false&&d.devMode===false&&d.status==='PAID'&&
        d.id===payment.gateway_payment_id&&d.externalId===orderId&&
        Number.isSafeInteger(Number(d.amount))&&Number(d.amount)===expectedCents;
    });
  }
  if(!authenticatedDetails)return reply({status:'awaiting_verified_details',error:'Aguardando confirmação completa do provedor'},409);
  const {data:finalized,error:finalizeError}=await db.rpc('ce_finalize_abacate_provider_checked_pix',{
    p_payment_id:payment.id,
    p_provider_payment_id:payment.gateway_payment_id,
    p_amount_cents:Math.round(Number(payment.amount)*100),
  });
  if(finalizeError||finalized?.success!==true)return reply({error:'Conciliação pendente'},503);
  return reply({status:'confirmed',providerStatus:'PAID'});
 }catch{return reply({error:'Consulta indisponível no momento'},503)}
});
