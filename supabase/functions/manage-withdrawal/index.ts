import {serve} from 'https://deno.land/std@0.190.0/http/server.ts';
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const cors={'Access-Control-Allow-Origin':'https://www.cidadeexpress.com.br','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Content-Type':'application/json'};
const reply=(data:any,status=200)=>new Response(JSON.stringify(data),{status,headers:cors});
serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply({error:'Método não permitido'},405);
 const db=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}});
 try{
 const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]||'';
 const {data:{user}}=await db.auth.getUser(token);
 if(!user)return reply({error:'Não autenticado'},401);
 const {data:a}=await db.from('users').select('user_type').eq('id',user.id).maybeSingle();
 if(a?.user_type!=='admin')return reply({error:'Acesso restrito a administradores'},403);
 const body=await req.json().catch(()=>({})),id=String(body.withdrawal_id||''),action=String(body.action||'');
 if(!/^[0-9a-f-]{36}$/i.test(id)||!['approve','reject'].includes(action))return reply({error:'Operação inválida'},422);
 const {data:w}=await db.from('withdrawals').select('id,user_id,amount,status,requires_facial_review,facial_reviewed_at').eq('id',id).maybeSingle();
 if(!w||w.status!=='pending')return reply({error:'Solicitação não está pendente'},409);
 if(action==='approve'&&w.requires_facial_review&&!w.facial_reviewed_at)return reply({error:'Revisão facial pendente'},409);
 const reason=String(body.reason||'').trim().slice(0,400);
 if(action==='reject'&&!reason)return reply({error:'Motivo obrigatório'},422);
 const updates=action==='approve'?{status:'approved',processed_by:user.id,processed_at:new Date().toISOString()}:
 {status:'rejected',rejection_reason:reason,processed_by:user.id,processed_at:new Date().toISOString()};
 const {data:done,error:e}=await db.from('withdrawals').update(updates).eq('id',id).eq('status','pending').select('id').maybeSingle();
 if(e||!done)return reply({error:'Solicitação já avaliada'},409);
 await db.from('notifications').insert({user_id:w.user_id,title:action==='approve'?'Saque aprovado':'Saque recusado',
 message:action==='approve'?'Sua solicitação foi aprovada e seguirá para processamento Pix.':'Saque recusado: '+reason,
 type:action==='approve'?'withdrawal_approved':'withdrawal_rejected',data:{withdrawal_id:id}});
 if(action==='reject')return reply({success:true,status:'rejected'});
 try{
 const response=await fetch((Deno.env.get('SUPABASE_URL')||'')+'/functions/v1/process-abacatepay-withdrawal',{method:'POST',
 headers:{Authorization:'Bearer '+token,apikey:Deno.env.get('SUPABASE_ANON_KEY')||'','Content-Type':'application/json'},
 body:JSON.stringify({action:'process',withdrawal_id:id}),signal:AbortSignal.timeout(25000)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)return reply({success:true,status:'approved',payout_pending:true,warning:'Pix não confirmado. Revisão administrativa obrigatória.'});
 return reply({success:true,status:result.status||'processing',transfer_id:result.transfer_id||null});
 }catch{return reply({success:true,status:'approved',payout_pending:true,warning:'Envio não confirmado; conciliar antes de repetir.'});}
 }catch{return reply({error:'Falha administrativa'},500)}
});
