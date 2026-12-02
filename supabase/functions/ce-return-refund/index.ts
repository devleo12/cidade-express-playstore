import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const CORS={'Access-Control-Allow-Origin':'https://www.cidadeexpress.com.br','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json'};
const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:CORS});
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:CORS});
 if(req.method!=='POST')return reply({error:'Método não permitido'},405);
 try{
  const jwt=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!jwt)return reply({error:'Autenticação necessária'},401);
  const db=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}});
  const {data:{user},error}=await db.auth.getUser(jwt);
  if(error||!user||user.id!=='dbb81176-8213-4353-a98b-d02689ab54a8'||user.email?.toLowerCase()!=='contato@idenweb.com.br')return reply({error:'Somente o super admin pode executar estornos'},403);
  const {data:actor}=await db.from('users').select('user_type').eq('id',user.id).maybeSingle();
  if(actor?.user_type!=='admin')return reply({error:'Perfil administrativo não confirmado'},403);
  const body=await req.json().catch(()=>({}));
  const caseId=String(body.caseId||'');
  if(!/^[0-9a-f-]{36}$/i.test(caseId)||body.confirmation!=='ESTORNAR INTEGRALMENTE')return reply({error:'Confirmação explícita obrigatória'},422);
  if(Deno.env.get('ABACATEPAY_ENVIRONMENT')!=='production')return reply({error:'Ambiente do gateway não confirmado'},503);
  const key=Deno.env.get('ABACATEPAY_API_KEY');if(!key)return reply({error:'Credencial do provedor indisponível'},503);
  // A operação registra status PROCESSING ANTES da chamada externa.
  // Repetir uma requisição não provoca segunda chamada nem segundo estorno.
  const {data:claim,error:claimError}=await db.rpc('ce_return_refund_claim',{p_case_id:caseId,p_admin_id:user.id});
  if(claimError||!claim)return reply({error:claimError?.message||'Não foi possível reservar a operação de estorno'},409);
  let providerId:null|string=null,status='UNKNOWN';
  try{
   const response=await fetch('https://api.abacatepay.com/v2/transparents/refund',{
    method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
    body:JSON.stringify({id:claim.provider_payment_id,reason:`Cidade Express / caso ${caseId}: ${claim.reason}`.slice(0,500)}),
    signal:AbortSignal.timeout(18000)
   });
   const envelope=await response.json().catch(()=>({}));
   if(response.ok&&envelope?.success===true&&envelope?.data?.id){
    providerId=String(envelope.data.id);status=String(envelope.data.status||'PENDING').toUpperCase();
    // O webhook assinado confirmará a baixa financeira no banco. Nunca completar pelo HTTP 200.
    await db.rpc('ce_return_refund_provider_ack',{p_case_id:caseId,p_refund_id:claim.refund_id,p_provider_refund_id:providerId,p_provider_status:status});
    return reply({success:true,status:'refund_processing',providerStatus:status,providerReference:providerId,
     message:'Provedor respondeu. A confirmação financeira definitiva será processada por webhook.'});
   }
   status='UNKNOWN_'+response.status;
  }catch{status='UNKNOWN_TIMEOUT';}
  await db.rpc('ce_return_refund_provider_ack',{p_case_id:caseId,p_refund_id:claim.refund_id,p_provider_refund_id:providerId,p_provider_status:status});
  return reply({success:false,status:'refund_processing',error:'Resultado do provedor inconclusivo. Não reenvie; concilie a operação manualmente.'},503);
 }catch{return reply({error:'Falha no processamento; nenhuma nova tentativa automática será iniciada'},500);}
});
