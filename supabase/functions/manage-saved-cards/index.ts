import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const cors = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Content-Type':'application/json'};
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers:cors});
 if(req.method!=='POST')return new Response(JSON.stringify({error:'Método inválido'}),{status:405,headers:cors});
 try{
  const token=(req.headers.get('Authorization')||'').replace(/^Bearer\s+/i,'').trim();
  if(!token)throw new Error('Sessão necessária');
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
  const {data:{user},error}=await db.auth.getUser(token);
  if(error||!user)return new Response(JSON.stringify({error:'Não autorizado'}),{status:401,headers:cors});
  const body=await req.json();
  if(body.action==='list'){
   const {data,error}=await db.from('ce_saved_payment_cards').select('id,brand,last4,expiry_month,expiry_year').eq('user_id',user.id).order('created_at',{ascending:false});
   if(error)throw error;
   return new Response(JSON.stringify({cards:data}),{headers:cors});
  }
  if(body.action==='delete' && /^[0-9a-f-]{36}$/i.test(String(body.id||''))){
   const {error}=await db.from('ce_saved_payment_cards').delete().eq('id',body.id).eq('user_id',user.id);
   if(error)throw error;
   return new Response(JSON.stringify({ok:true}),{headers:cors});
  }
  return new Response(JSON.stringify({error:'Operação inválida'}),{status:400,headers:cors});
 }catch(_error){return new Response(JSON.stringify({error:'Não foi possível gerenciar os cartões.'}),{status:500,headers:cors})}
});
