import { createClient } from "https://esm.sh/@supabase/supabase-js@2.116.0";
const db=()=>createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
const encoder=new TextEncoder();
const b64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const digest=async(x:string)=>b64(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(x))));
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
Deno.serve(async req=>{
 if(req.method!=='POST')return json({error:'Método não permitido'},405);
 try{
  const {ticket}=await req.json().catch(()=>({}));
  const client=db();
  const bearer=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]||'';
  const planCheck = !bearer && typeof ticket === 'string' && /^cep_[A-Za-z0-9_-]{43}$/.test(ticket);
  let link:{company_id:string,owner_id:string};
  if(bearer){
    // Login direto pelo painel Comzyra: autenticação sempre validada no Auth Cidade Express.
    const {data:{user},error:userError}=await client.auth.getUser(bearer);
    if(userError||!user||user.is_anonymous)return json({error:'Sessão Cidade Express inválida'},401);
    const {data:company,error:ownerError}=await client.from('companies').select('id,owner_id').eq('owner_id',user.id).maybeSingle();
    if(ownerError||!company)return json({error:'Nenhuma loja vinculada a esta identidade'},403);
    const {data:conn,error:connectionError}=await client.from('external_integration_connections')
      .select('id,access_source').eq('company_id',company.id).eq('provider','comzyra').eq('status','active').maybeSingle();
    if(connectionError||!conn)return json({error:'Conecte o Comzyra pelo painel Cidade Express antes de entrar'},403);
    if(conn.access_source!=='city_express')return json({error:'Entre com sua conta original do Comzyra.'},403);
    link={company_id:company.id,owner_id:user.id};
  }else{
    if(!planCheck&&(typeof ticket!=='string'||!/^ces_[A-Za-z0-9_-]{43}$/.test(ticket)))return json({error:'Autorização inválida'},401);
    const {data:redeemed,error:redeemErr}=await client.rpc('ce_redeem_comzyra_sso_ticket',{p_hash:await digest(ticket)});
    if(redeemErr||!redeemed?.length)return json({error:'Autorização expirada ou utilizada'},401);
    link=redeemed[0];
  }
  const {data:company,error:companyError}=await client.from('companies').select('id,owner_id,name,phone,address,email').eq('id',link.company_id).eq('owner_id',link.owner_id).maybeSingle();
  if(companyError||!company)return json({error:'Empresa inválida'},403);
  if(planCheck){
   const {data,error}=await client.auth.admin.getUserById(link.owner_id);
   if(error||!data.user||data.user.is_anonymous)return json({error:'Identidade da loja indisponível'},403);
   return json({verified_email:data.user.email_confirmed_at?data.user.email??null:null});
  }
  const now=new Date().toISOString();
  const [subscription,promotional]=await Promise.all([
   client.from('comzyra_api_subscriptions').select('status,last_payment_status,paid_through').eq('company_id',company.id).maybeSingle(),
   client.from('comzyra_api_promotional_grants').select('expires_at').eq('company_id',company.id).is('revoked_at',null).lte('starts_at',now).gt('expires_at',now).order('expires_at',{ascending:false}).limit(1).maybeSingle()
  ]);
  if(subscription.error||promotional.error)return json({error:'Falha ao validar benefício'},503);
  const s=subscription.data,paid=s?.status==='authorized'&&s?.last_payment_status==='approved'&&s?.paid_through&&Date.parse(s.paid_through)>Date.now()?s.paid_through:null;
  const promo=promotional.data?.expires_at||null;
  const until=paid&&promo?(Date.parse(paid)>Date.parse(promo)?paid:promo):paid||promo;
  if(!until)return json({error:'Benefício Comzyra inativo'},402);
  const {data:authUser,error:authError}=await client.auth.admin.getUserById(link.owner_id);
  if(authError||!authUser.user)return json({error:'Identidade não encontrada'},403);
  return json({company_id:company.id,owner_id:link.owner_id,company_name:company.name,contact_email:authUser.user.email||company.email||null,phone:company.phone||null,address:company.address||null,entitlement_expires_at:until});
 }catch(e){console.error('integration-identity',e instanceof Error?e.message:'unexpected');return json({error:'Erro ao verificar integração'},500)}
});
