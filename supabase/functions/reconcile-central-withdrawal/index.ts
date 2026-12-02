import {serve} from 'https://deno.land/std@0.190.0/http/server.ts'
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.45.0'
const headers={'Access-Control-Allow-Origin':'https://www.cidadeexpress.com.br','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Content-Type':'application/json'}
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers})
serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 if(req.method!=='POST')return respond({error:'Método inválido'},405)
 const db=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}})
 const {data:{user}}=await db.auth.getUser(req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]||'')
 if(!user)return respond({error:'Não autenticado'},401)
 const {data:admin}=await db.from('users').select('user_type').eq('id',user.id).maybeSingle()
 if(admin?.user_type!=='admin')return respond({error:'Acesso restrito'},403)
 const {withdrawal_id}=await req.json().catch(()=>({}));const id=String(withdrawal_id||'')
 if(!/^[0-9a-f-]{36}$/i.test(id))return respond({error:'ID inválido'},422)
 const {data:w}=await db.from('withdrawals').select('id,status,provider_status,gateway_transfer_id').eq('id',id).maybeSingle()
 if(!w||!['processing','completed'].includes(w.status))return respond({error:'Saque não requer conciliação'},409)
 const key=Deno.env.get('ABACATEPAY_API_KEY');if(!key)return respond({error:'Chave ausente'},503)
 const externalId='ce-central-withdraw-'+id
 const url=`https://api.abacatepay.com/v2/pix/get?externalId=${encodeURIComponent(externalId)}`
 try{
  const res=await fetch(url,{headers:{Authorization:`Bearer ${key}`},signal:AbortSignal.timeout(13000)})
  const body=await res.json().catch(()=>({}));const pix=body?.data
  if(!res.ok||body?.success!==true||!pix?.id)return respond({error:'Provedor não confirmou transferência. Não repetir.'},503)
  if(w.gateway_transfer_id&&w.gateway_transfer_id!==pix.id)return respond({error:'Divergência de referência: revisão obrigatória'},409)
  const state=String(pix.status||'PENDING').toUpperCase()
  if(state==='COMPLETE')await db.from('withdrawals').update({status:'completed',provider_status:state,gateway_transfer_id:pix.id,provider_last_synced_at:new Date().toISOString(),completed_at:new Date().toISOString()}).eq('id',id).eq('status','processing')
  else if(state==='FAILED'){
   await db.from('withdrawals').update({provider_status:'FAILED',gateway_transfer_id:pix.id,provider_last_synced_at:new Date().toISOString()}).eq('id',id).eq('status','processing')
   await db.rpc('ce_refund_failed_central_withdrawal',{p_withdrawal_id:id,p_reason:'Falha confirmada pela consulta do provedor'})
  }else await db.from('withdrawals').update({provider_status:state,gateway_transfer_id:pix.id,provider_last_synced_at:new Date().toISOString()}).eq('id',id).eq('status','processing')
  return respond({success:true,status:state,transferId:pix.id})
 }catch(e){return respond({error:'Provedor indisponível; saque mantido em análise'},503)}
})
