import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
const headers={'Access-Control-Allow-Origin':'https://www.cidadeexpress.com.br','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Content-Type':'application/json'}
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers})
serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 if(req.method!=='POST')return respond({error:'Método inválido'},405)
 const db=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}})
 try{
  const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]||''
  const {data:{user},error:authErr}=await db.auth.getUser(token)
  if(authErr||!user)return respond({error:'Não autenticado'},401)
  const {data:admin}=await db.from('users').select('user_type').eq('id',user.id).maybeSingle()
  if(admin?.user_type!=='admin')return respond({error:'Processamento restrito à administração'},403)
  const body=await req.json().catch(()=>({}));const withdrawalId=String(body.withdrawal_id||'')
  if(!/^[0-9a-f-]{36}$/i.test(withdrawalId)||body.action!=='process')return respond({error:'Saque inválido'},422)
  if(Deno.env.get('ABACATEPAY_ENVIRONMENT')!=='production')return respond({error:'Configuração de produção não confirmada. Saque bloqueado.'},503)
  const apiKey=Deno.env.get('ABACATEPAY_API_KEY')
  if(!apiKey)return respond({error:'Gateway de pagamento indisponível'},503)
  const {data:wd}=await db.from('withdrawals').select('id,status,user_id,processed_by').eq('id',withdrawalId).maybeSingle()
  if(!wd||wd.status!=='approved'||wd.processed_by!==user.id)return respond({error:'Saque ainda não aprovado pelo administrador responsável ou já processado'},409)
  // Primeira reserva de saldo e mudança de estado em uma transação no PostgreSQL.
  const {data:claim,error:claimErr}=await db.rpc('ce_claim_central_withdrawal',{p_withdrawal_id:withdrawalId,p_admin_id:user.id})
  if(claimErr||!claim)return respond({error:'Não foi possível reservar o saldo sem duplicidade. Consulte o pedido.'},409)
  const amount=Number(claim.amount_cents)
  const externalId=String(claim.external_id)
  try{
   const transfer=await fetch('https://api.abacatepay.com/v2/pix/send',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},
    body:JSON.stringify({externalId,amount,pix:{type:claim.pix_type,key:claim.pix_key},description:'Saque Cidade Express autorizado'}),signal:AbortSignal.timeout(18000)})
   const data=await transfer.json().catch(()=>({}));const pix=data?.data
   if(!transfer.ok||data?.success!==true||!pix?.id){
    await db.from('withdrawals').update({provider_status:'UNKNOWN',failure_reason:'Transferência não confirmada. Conciliar na AbacatePay antes de qualquer reenvio.'}).eq('id',withdrawalId).eq('status','processing')
    return respond({error:'Não foi possível confirmar o Pix. Saldo reservado até conciliação; não repetir envio.',status:'UNKNOWN'},503)
   }
   if(pix.devMode===true||Number(pix.amount)!==amount){
    await db.from('withdrawals').update({gateway_transfer_id:pix.id,provider_status:'UNKNOWN',failure_reason:'Inconsistência de ambiente ou valor; verificar provedor.'}).eq('id',withdrawalId)
    return respond({error:'Transferência exige verificação de ambiente e valor'},503)
   }
   const providerStatus=String(pix.status||'PENDING').toUpperCase()
   await db.from('withdrawals').update({gateway_transfer_id:pix.id,provider_status:providerStatus,provider_last_synced_at:new Date().toISOString(),
    status:providerStatus==='COMPLETE'?'completed':'processing',completed_at:providerStatus==='COMPLETE'?new Date().toISOString():null}).eq('id',withdrawalId).eq('status','processing')
   if(providerStatus==='FAILED'){
    await db.rpc('ce_refund_failed_central_withdrawal',{p_withdrawal_id:withdrawalId,p_reason:'Recusa confirmada da AbacatePay'})
   }
   return respond({success:providerStatus!=='FAILED',transfer_id:pix.id,status:providerStatus})
  }catch(e){
   await db.from('withdrawals').update({provider_status:'UNKNOWN',failure_reason:'Timeout/erro de rede. Consultar pelo externalId antes de tentar novamente.'}).eq('id',withdrawalId).eq('status','processing')
   return respond({error:'Pix inconclusivo; consultar o provedor, sem reenvio automático'},503)
  }
 }catch(e){console.error('central payout failed');return respond({error:'Falha interna de processamento; requer verificação'},500)}
})
