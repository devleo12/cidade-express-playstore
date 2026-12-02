import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const h={'Access-Control-Allow-Origin':'https://www.cidadeexpress.com.br','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Content-Type':'application/json','Cache-Control':'no-store'};
const reply=(d:any,s=200)=>new Response(JSON.stringify(d),{status:s,headers:h});
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:h});
 const db=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}});
 const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]||'';
 const {data:{user}}=await db.auth.getUser(token);
 if(!user)return reply({error:'Não autenticado'},401);
 const {data:profile}=await db.from('users').select('user_type').eq('id',user.id).maybeSingle();
 if(profile?.user_type!=='admin')return reply({error:'Somente administração'},403);
 const apiKey=Deno.env.get('ABACATEPAY_API_KEY');if(!apiKey)return reply({error:'AbacatePay indisponível'},503);
 try{
 const result=await fetch('https://api.abacatepay.com/v2/reports/run?reportId=balance_now',{headers:{Authorization:'Bearer '+apiKey},signal:AbortSignal.timeout(14000)});
 const envelope=await result.json().catch(()=>({}));if(!result.ok||envelope?.success!==true)return reply({error:'Extrato não confirmado'},502);
 const b=envelope.data?.balance||envelope.data?.summary||envelope.data||{};
 const fields=[b.availableCents,b.available_cents,envelope.data?.availableCents,envelope.data?.available_cents];
 const candidate=fields.find(x=>(typeof x==='number'||typeof x==='string')&&/^\d+$/.test(String(x)));
 const balance=candidate===undefined?null:Number(candidate)/100;
 const {data:wallets}=await db.from('wallets').select('balance,users!inner(user_type)').in('users.user_type',['courier','company']);
 let courierLiability=0,storeLiability=0;
 for(const w of wallets||[]){if((w as any).users?.user_type==='courier')courierLiability+=Number(w.balance||0);else storeLiability+=Number(w.balance||0);}
 const {data:pending}=await db.from('withdrawals').select('amount').eq('status','processing');
 const pendingAmount=(pending||[]).reduce((a:any,v:any)=>a+Number(v.amount||0),0);
 return reply({accountType:'platform_custody',provider:'abacatepay',balance,providerSyncedAt:new Date().toISOString(),courierLiability,storeLiability,pendingCourierWithdrawals:pendingAmount,
 freePlatformBalance:balance===null?null:balance-courierLiability-storeLiability-pendingAmount,
 reconciliationStatus:balance===null?'unverified':balance<courierLiability+storeLiability+pendingAmount?'deficit':'ok',payments:[]});
 }catch{return reply({error:'Saldo principal não verificado no provedor'},502);}
});
