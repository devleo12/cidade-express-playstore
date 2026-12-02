import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
const headers={'Access-Control-Allow-Origin':'https://www.cidadeexpress.com.br','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Content-Type':'application/json'}
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers})
const digits=(x:unknown)=>String(x??'').replace(/\D/g,'')
serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 if(req.method!=='POST')return reply({error:'Método não permitido'},405)
 try{
  const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]||''
  const db=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}})
  const {data:{user},error:e}=await db.auth.getUser(token)
  if(e||!user)return reply({error:'Entre na sua conta'},401)
  const body=await req.json().catch(()=>({}));const amount=Number(body.amount),pixType=String(body.pix_key_type||''),pix=digits(body.pix_key)
  if(!Number.isFinite(amount)||Math.round(amount*100)!==amount*100||amount<=0)return reply({error:'Informe um valor válido em reais'},422)
  const {data:profile}=await db.from('users').select('id,user_type,cpf,name,sensitive_identity_changed_at').eq('id',user.id).maybeSingle()
  if(!profile||!['company','courier'].includes(profile.user_type))return reply({error:'Perfil não autorizado'},403)
  let registered='';let kind='';let minimum=0
  if(profile.user_type==='courier'){
   const {data:c}=await db.from('couriers').select('cpf').eq('user_id',user.id).maybeSingle()
   registered=digits(c?.cpf||profile.cpf);kind='cpf';minimum=50
  }else{
   const {data:c}=await db.from('companies').select('cnpj,registration_document_type').eq('owner_id',user.id).limit(1).maybeSingle()
   kind=c?.registration_document_type==='cpf'?'cpf':'cnpj'
   registered=digits(kind==='cpf'?profile.cpf:c?.cnpj);minimum=100
  }
  if(pixType!==kind||pix!==registered||pix.length!==(kind==='cpf'?11:14))return reply({error:`Saque permitido somente na chave ${kind.toUpperCase()} cadastrada do titular; e-mail, telefone ou chave aleatória não são aceitos.`},422)
  if(amount<minimum)return reply({error:`Saque mínimo de R$ ${minimum.toFixed(2)}`},422)
  const {data:wallet}=await db.from('wallets').select('id,balance').eq('user_id',user.id).maybeSingle()
  if(!wallet||Number(wallet.balance)<amount)return reply({error:'Saldo disponível insuficiente'},409)
  const {data:inProgress}=await db.from('withdrawals').select('id').eq('user_id',user.id).in('status',['pending','approved','processing','awaiting_authorization']).limit(1)
  if(inProgress?.length)return reply({error:'Já existe um saque pendente ou em processamento'},409)
  const recentIdentity=profile.sensitive_identity_changed_at&&Date.now()-new Date(profile.sensitive_identity_changed_at).getTime()<7*86400000
  const {data:withdrawal,error:ins}=await db.from('withdrawals').insert({user_id:user.id,wallet_id:wallet.id,amount,status:'pending',user_type:profile.user_type,pix_key:pix,pix_key_type:kind,
   requested_at:new Date().toISOString(),requires_facial_review:Boolean(recentIdentity),review_reason:recentIdentity?'Alteração de identidade há menos de 7 dias':null,
   identity_snapshot:{document_type:kind,document_last4:pix.slice(-4),sensitive_identity_changed_at:profile.sensitive_identity_changed_at||null}}).select('id,amount,status').single()
  if(ins||!withdrawal)return reply({error:'Não foi possível registrar o pedido de saque'},409)
  const {data:admins}=await db.from('users').select('id').eq('user_type','admin')
  if(admins?.length)await db.from('notifications').insert(admins.map((a:any)=>({user_id:a.id,title:'Solicitação de saque — aprovação necessária',message:`Saque de R$ ${amount.toFixed(2)} requer análise administrativa.`,type:'withdrawal_requested',data:{withdrawal_id:withdrawal.id}})))
  return reply({success:true,withdrawal,requires_facial_review:Boolean(recentIdentity)})
 }catch(e){console.error('request withdrawal internal failure');return reply({error:'Erro ao registrar solicitação de saque'},500)}
})
