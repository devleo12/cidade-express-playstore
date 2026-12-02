// Exclui logicamente uma conta sem apagar o histórico financeiro.
// APENAS a identidade autenticada do super administrador pode acionar esta função.
// Requer reautenticação com senha e confirmação textual; não solicita senha de terceiros.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.116.0';

const SUPER_ADMIN_ID = 'dbb81176-8213-4353-a98b-d02689ab54a8';
const SUPER_ADMIN_EMAIL = 'contato@idenweb.com.br';
const ORIGINS = ['https://www.cidadeexpress.com.br','https://cidadeexpress.com.br','capacitor://localhost','https://localhost'];
const hd = (req: Request) => {
  const origin = req.headers.get('origin') || '';
  return {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store',
    'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info',
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
    ...(ORIGINS.includes(origin) ? {'Access-Control-Allow-Origin':origin} : {}),
    Vary:'Origin'
  };
};
const reply=(req:Request,data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:hd(req)});

Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:hd(req)});
  if(req.method!=='POST')return reply(req,{error:'Método não autorizado'},405);
  try{
    const jwt=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]||'';
    const url=Deno.env.get('SUPABASE_URL')||'';
    const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
    const anon=Deno.env.get('SUPABASE_ANON_KEY')||'';
    const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user:actor},error}=await db.auth.getUser(jwt);
    if(error||!actor||actor.id!==SUPER_ADMIN_ID||actor.email?.toLowerCase()!==SUPER_ADMIN_EMAIL||!actor.email_confirmed_at)
      return reply(req,{error:'Acesso exclusivo ao super admin'},403);
    const {data:profile}=await db.from('users').select('email,user_type').eq('id',actor.id).maybeSingle();
    if(profile?.user_type!=='admin'||profile.email?.toLowerCase()!==SUPER_ADMIN_EMAIL)
      return reply(req,{error:'Privilégio inválido'},403);
    const input=await req.json().catch(()=>({}));
    const targetId=String(input.userId||''),action=String(input.action||''),reason=String(input.reason||'').trim();
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId)||targetId===SUPER_ADMIN_ID)
      return reply(req,{error:'Conta inválida'},422);
    const {data:target,error:targetError}=await db.from('users').select('id,email,user_type').eq('id',targetId).maybeSingle();
    if(targetError||!target)return reply(req,{error:'Conta não encontrada'},404);
    if(['admin','staff'].includes(target.user_type))return reply(req,{error:'Contas administrativas exigem fluxo separado'},403);

    const blockers:string[]=[];
    const {data:wallets,error:walletError}=await db.from('wallets').select('balance').eq('user_id',targetId);
    if(walletError)throw Error('Falha ao validar carteiras');
    if((wallets||[]).some((w:any)=>Math.abs(Number(w.balance))>0.0001))blockers.push('Saldo na carteira');
    const {data:companies,error:companiesError}=await db.from('companies').select('id').eq('owner_id',targetId);
    const {data:couriers,error:couriersError}=await db.from('couriers').select('id').eq('user_id',targetId);
    if(companiesError||couriersError)throw Error('Falha ao consultar vínculos');
    const countUnfinished=async(table:string,column:string,ids:string[],excluded:string[])=>{
      if(!ids.length)return 0;
      let q=db.from(table).select('id',{count:'exact',head:true});
      q=ids.length===1?q.eq(column,ids[0]):q.in(column,ids);
      if(excluded.length)q=q.not('status','in','('+excluded.join(',')+')');
      const {count,error}=await q;
      if(error)throw Error('Não foi possível validar obrigações: '+table);
      return count||0;
    };
    if(await countUnfinished('orders','client_id',[targetId],['delivered','cancelled']))blockers.push('Pedidos em andamento');
    if(await countUnfinished('orders','company_id',(companies||[]).map((c:any)=>c.id),['delivered','cancelled']))blockers.push('Pedidos ativos em estabelecimento');
    if(await countUnfinished('orders','courier_id',(couriers||[]).map((c:any)=>c.id),['delivered','cancelled']))blockers.push('Entregas em andamento');
    if(await countUnfinished('withdrawals','user_id',[targetId],['completed','rejected','failed']))blockers.push('Saques ainda pendentes');
    const {data:returns,error:returnsError}=await db.from('ce_return_cases').select('order_id')
      .in('status',['requested','store_review','accepted','pickup_pending','item_received','exchange_in_progress','refund_ready','refund_processing']).limit(300);
    if(returnsError)throw Error('Falha ao validar estornos');
    const affectedOrderIds=(returns||[]).map((r:any)=>r.order_id);
    if(affectedOrderIds.length){
      const filters=['client_id.eq.'+targetId,...((companies||[]).length?['company_id.in.('+(companies||[]).map((c:any)=>c.id).join(',')+')']:[])];
      const {data,error}=await db.from('orders').select('id').in('id',affectedOrderIds).or(filters.join(',')).limit(1);
      if(error)throw Error('Falha ao validar estornos');
      if(data?.length)blockers.push('Troca, devolução ou estorno pendente');
    }
    if(action==='preflight')return reply(req,{
      allowed:blockers.length===0,target:{id:target.id,email:target.email,userType:target.user_type},blockers,
      policy:'Exclusão lógica, preservando histórico e bloqueando obrigações ainda abertas'
    });
    if(action!=='delete')return reply(req,{error:'Ação não reconhecida'},422);
    if(reason.length<15||reason.length>500)return reply(req,{error:'Informe justificativa de 15 a 500 caracteres'},422);
    if(blockers.length){await db.from('ce_admin_deletion_audit').insert({actor_id:actor.id,target_user_id:targetId,reason,outcome:'blocked',blockers});return reply(req,{error:'Exclusão bloqueada',blockers},409);}
    if(input.confirmation!=='EXCLUIR '+target.email)return reply(req,{error:'Confirmação textual inválida'},422);
    if(typeof input.password!=='string'||!input.password||input.password.length>1024)
      return reply(req,{error:'Sua senha de super admin é necessária'},422);
    const check=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false}});
    const verified=await check.auth.signInWithPassword({email:actor.email!,password:input.password});
    if(verified.error||verified.data.user?.id!==actor.id||!verified.data.session)
      return reply(req,{error:'Falha na verificação de identidade'},403);
    const revoke=await db.auth.admin.signOut(verified.data.session.access_token,'local');
    if(revoke.error)return reply(req,{error:'Falha ao encerrar sessão de verificação'},503);
    const audit=await db.from('ce_admin_deletion_audit').insert({actor_id:actor.id,target_user_id:targetId,reason,outcome:'requested'}).select('id').single();
    if(audit.error)throw Error('Auditoria indisponível');
    const deletion=await db.auth.admin.deleteUser(targetId,true);
    if(deletion.error){await db.from('ce_admin_deletion_audit').update({outcome:'failed'}).eq('id',audit.data.id);return reply(req,{error:'A identidade não pôde ser encerrada'},409);}
    const redacted=await db.from('users').update({name:'Conta excluída',email:'deleted-'+targetId+'@deleted.invalid',phone:null,cpf:null,avatar_url:null,address:null,is_blocked:true}).eq('id',targetId);
    const anonymized=await db.from('profiles').update({first_name:null,last_name:null,email:null,phone:null,cpf:null,avatar_url:null}).eq('id',targetId);
    const stores=(companies||[]).length?await db.from('companies').update({status:'bloqueado',is_open:false}).eq('owner_id',targetId):{error:null};
    const drivers=(couriers||[]).length?await db.from('couriers').update({status:'bloqueado',is_online:false}).eq('user_id',targetId):{error:null};
    if(redacted.error||anonymized.error||stores.error||drivers.error){
      await db.from('ce_admin_deletion_audit').update({outcome:'failed'}).eq('id',audit.data.id);
      return reply(req,{error:'Identidade desativada; limpeza complementar pendente de revisão',needsReview:true},503);
    }
    await db.from('ce_admin_deletion_audit').update({outcome:'completed'}).eq('id',audit.data.id);
    return reply(req,{success:true,message:'Identidade encerrada; dados financeiros históricos preservados'});
  }catch(e){console.error('ce-superadmin-delete-user',e instanceof Error?e.message:'unknown');return reply(req,{error:'Falha ao processar solicitação. Não repita a exclusão sem conferir o estado da conta.'},503);}
});
