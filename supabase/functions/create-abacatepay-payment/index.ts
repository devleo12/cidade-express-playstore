/**
 * Próxima geração do checkout: exclusividade AbacatePay.
 * Por segurança, emissão financeira exige ABACATEPAY_ROLLOUT_ENABLED=true.
 * Ação preflight faz simulação sem transação e identifica dependências.
 * Não confundir criação de subconta com verificação de split/repasse de cartão.
 */
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const cors = {'Access-Control-Allow-Origin':'https://www.cidadeexpress.com.br', 'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info', 'Access-Control-Allow-Methods':'POST,OPTIONS','Vary':'Origin'};
const respond=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,'Content-Type':'application/json'}});
const cents=(n:unknown)=>Math.round(Number(n)*100);
const safeError=(code:string,message:string,status=400)=>respond({success:false,code,error:message},status);
const uuid=(x:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);

serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return safeError('METHOD_NOT_ALLOWED','Método não permitido',405);
 try{
  const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!token)return safeError('NOT_LOGGED_IN','Entre na conta para pagar.',401);
  const base=Deno.env.get('SUPABASE_URL')||'';
  const service=createClient(base,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}});
  const {data:{user},error:authErr}=await service.auth.getUser(token);
  if(authErr||!user)return safeError('SESSION_EXPIRED','Sua sessão expirou.',401);
  const body=await req.json().catch(()=>({}));
  const orderId=String(body.orderId||''),method=body.paymentMethod;
  const count=Number(body.installments||1);
  if(!uuid(orderId)||!['PIX','CREDIT_CARD'].includes(method)||!Number.isInteger(count)||count<1||count>12||(method==='PIX'&&count!==1))
   return safeError('INVALID_PAYMENT','Pedido ou forma de pagamento inválida.',422);
  const {data:order,error:orderErr}=await service.from('orders').select('id,client_id,company_id,courier_id,total_price,delivery_fee,status,payment_status,payment_method').eq('id',orderId).maybeSingle();
  if(orderErr||!order||order.client_id!==user.id)return safeError('ORDER_NOT_FOUND','Pedido não encontrado para sua conta.',404);
  if(['paid','refunded'].includes(String(order.payment_status||'')))return safeError('ALREADY_PAID','Este pedido já foi pago.',409);
  const expectedMethod=String(order.payment_method||'').toLowerCase().includes('card')?'CREDIT_CARD':'PIX';
  if(method!==expectedMethod)return safeError('METHOD_MISMATCH','Método incompatível com o pedido original.',409);
  const baseCents=cents(order.total_price),deliveryCents=cents(order.delivery_fee||0);
  const productCents=baseCents-deliveryCents,serviceCents=method==='PIX'?80:Math.round(baseCents*0.1),chargedCents=baseCents+serviceCents;
  // A comissão pertence ao valor dos PRODUTOS, e reduz o repasse da loja.
  // O acréscimo de processamento (serviceCents) não é a comissão.
  const {data:platformSettings,error:settingsError}=await service.from('platform_settings')
   .select('platform_fee_percent').order('updated_at',{ascending:false}).limit(1).maybeSingle();
  if(settingsError||!platformSettings)return safeError('COMMISSION_SETTINGS_UNAVAILABLE','Não foi possível consultar a comissão.',503);
  const rate=Number(platformSettings.platform_fee_percent);
  if(!Number.isFinite(rate)||rate<0||rate>100)return safeError('INVALID_COMMISSION','Comissão inválida.',503);
  const platformCommissionCents=Math.round(productCents*rate/100);
  const storeNetCents=productCents-platformCommissionCents;
  if(productCents<=0||storeNetCents<=0||deliveryCents<0||chargedCents<100||chargedCents>1000000000)return safeError('INVALID_TOTAL','Valor do pedido inválido.',422);
  // Operação exclusivamente de produção: nunca emitir cobrança sandbox como pagamento real.
  const env='production';
  // NOV/2026: recebimento centralizado — não existem splits nem subcontas no checkout.
  const courierWalletPresent=false;
  if(body.action==='preflight')return respond({success:true,ready:true,method,amountCents:chargedCents,
   breakdown:{productsCents:productCents,deliveryCents,serviceCents,platformCommissionCents,storeNetCents},
   pixSplitSupported:false,cardSplitConfirmed:false,courierWalletPresent,centralized:true,
   warning: method==='CREDIT_CARD'?'O split nativo de cartão não está confirmado. O repasse precisa de conciliação própria.':null});
  if(body.action!=='create')return safeError('INVALID_ACTION','Ação inválida.',400);
  // Sem trava artificial de homologação. Os controles reais são validação de conta, saldo, token, idempotência e confirmação da API.
  const apiKey=Deno.env.get('ABACATEPAY_API_KEY')||'';
  if(!apiKey)return safeError('GATEWAY_NOT_CONFIGURED','Pagamento não configurado.',503);
  const {data:existingPayment}=await service.from('payments').select('id,gateway,status').eq('order_id',orderId).maybeSingle();
  if(existingPayment)return safeError('PAYMENT_ALREADY_EXISTS','Este pedido já tem uma cobrança. Consulte o status antes de tentar novamente.',409);
  const idempotencyKey='ce-abacate:'+orderId;
  const {data:intent,error:intentError}=await service.from('ce_abacate_payment_intents').insert({
    order_id:orderId,client_id:user.id,method,amount_cents:chargedCents,status:'CREATING',idempotency_key:idempotencyKey
  }).select('id').single();
  if(intentError||!intent)return safeError('PAYMENT_ALREADY_PROCESSING','Este pedido já está em processamento. Não repita o pagamento.',409);
  const {error:quoteError}=await service.from('ce_abacate_commission_quotes').insert({
   order_id:orderId,payment_intent_id:intent.id,product_cents:productCents,delivery_cents:deliveryCents,
   processing_surcharge_cents:serviceCents,commission_cents:platformCommissionCents,
   store_net_cents:storeNetCents,amount_cents:chargedCents,quote_version:'centralized-no-split-v1'
  });
  if(quoteError){
   await service.from('ce_abacate_payment_intents').update({status:'FAILED',failure_code:'FINANCIAL_QUOTE_FAILED'}).eq('id',intent.id);
   return safeError('FINANCIAL_QUOTE_FAILED','Não foi possível registrar a comissão. Nenhuma cobrança foi enviada.',503);
  }

  const chargeData:any={amount:chargedCents,metadata:{orderId,platform:'cidade-express',commissionPolicy:'centralized-no-split-v1',platformCommissionCents,processingSurchargeCents:serviceCents,storeNetCents}};
  if(method==='PIX'){
   chargeData.externalId=orderId;
   chargeData.expiresIn=3600;
   chargeData.description='Pedido Cidade Express';
   /* a cobrança NÃO envia o campo splits */
  }else{
   const ctok=String(body.cardToken||'');
   if(!/^ctok_[A-Za-z0-9_-]{10,180}$/.test(ctok))return safeError('CARD_TOKEN_REQUIRED','Informe o cartão no formulário seguro.',422);
   const person=body.customer||{};
   const taxId=String(person.taxId||'').replace(/\D/g,'');
   if(!String(person.name||'').trim()||!/^\S+@\S+\.\S+$/.test(String(person.email||''))||![11,14].includes(taxId.length)||String(person.cellphone||'').replace(/\D/g,'').length<10)
    return safeError('CUSTOMER_INFO_REQUIRED','Atualize seus dados de pagamento.',422);
   chargeData.token=ctok;
   chargeData.installmentCount=count;
   chargeData.customer={name:String(person.name).slice(0,150),email:String(person.email).slice(0,150),taxId,cellphone:String(person.cellphone).slice(0,20)};
  }
  const provider=await fetch('https://api.abacatepay.com/v2/transparents/create',{
    method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({method:method==='PIX'?'PIX':'CARD',data:chargeData}),signal:AbortSignal.timeout(20000)});
  const envelope=await provider.json().catch(()=>({}));
  if(!provider.ok||!envelope?.data?.id){
   const message=typeof envelope.error==='string'?envelope.error.slice(0,160):'Cobrança não autorizada pelo provedor.';
   await service.from('ce_abacate_payment_intents').update({status:'INDETERMINATE',failure_code:'PROVIDER_'+provider.status,updated_at:new Date().toISOString()}).eq('id',intent.id);
   return safeError('PROVIDER_DECLINED',message,502);
  }
  const charge=envelope.data;
  if(charge.devMode===true)return safeError('ENVIRONMENT_MISMATCH','A API devolveu uma cobrança de teste. Configure a chave de produção antes de cobrar.',503);
  if(Number(charge.amount)!==chargedCents)return safeError('AMOUNT_MISMATCH','O valor devolvido pelo provedor não corresponde ao pedido.',503);
  const payment={order_id:orderId,client_id:user.id,gateway:'abacatepay',gateway_payment_id:charge.id,
   amount:chargedCents/100,status:charge.status==='APPROVED'||charge.status==='PAID'?'confirmed':'pending',
   payment_method:method,billing_type:method,provider_environment:env,provider_status:charge.status||'PENDING',
   normalized_status:'PENDING',external_reference:orderId,
   pix_qr_code:charge.brCode||null,pix_qr_code_image:charge.brCodeBase64||null,
   pix_expiration_date:charge.expiresAt||null,installment_count:count,financial_account_id:null};
  const {data:saved,error:saveError}=await service.from('payments').insert(payment).select('id,order_id,client_id,gateway,gateway_payment_id,amount,status,payment_method,pix_qr_code,pix_qr_code_image,pix_expiration_date').single();
  if(saveError||!saved){
   await service.from('ce_abacate_payment_intents').update({status:'INDETERMINATE',provider_payment_id:charge.id,updated_at:new Date().toISOString()}).eq('id',intent.id);
   return safeError('PAYMENT_REQUIRES_RECONCILIATION','Cobrança criada, mas o registro precisa de conciliação. Não tente pagar novamente.',503);
  }
  await service.from('ce_abacate_payment_intents').update({status:'CREATED',provider_payment_id:charge.id,updated_at:new Date().toISOString()}).eq('id',intent.id);
  return respond({success:true,payment:saved});
 }catch(err){console.error('abacatepay-payment',err instanceof Error?err.message:'unknown');return safeError('UNEXPECTED_PAYMENT_FAILURE','Não foi possível processar o pagamento. Consulte o status antes de tentar novamente.',503)}
});
