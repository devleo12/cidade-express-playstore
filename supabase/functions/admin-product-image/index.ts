import { handleBatch, imageRequest } from './batch.ts';
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const origins=['https://www.cidadeexpress.com.br','https://cidadeexpress.com.br','capacitor://localhost','https://localhost'];
Deno.serve(async req=>{
 const origin=req.headers.get('origin')||'';
 const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS',...(origins.includes(origin)?{'Access-Control-Allow-Origin':origin}:{})};
 const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply({error:'Método inválido'},405);
 try{
 const db=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}});
 const {data:{user}}=await db.auth.getUser(req.headers.get('authorization')?.replace(/^Bearer /i,'')||'');
 if(!user||user.id!=='dbb81176-8213-4353-a98b-d02689ab54a8'||user.email?.toLowerCase()!=='contato@idenweb.com.br')return reply({error:'Acesso negado'},403);
 const {data:actor}=await db.from('users').select('user_type').eq('id',user.id).maybeSingle();
 if(actor?.user_type!=='admin')return reply({error:'Acesso negado'},403);
 const b=await req.json().catch(()=>null);
 if(!b||typeof b.sessionId!=='string'||typeof b.action!=='string')return reply({error:'Requisição inválida'},400);
 const {data:s}=await db.from('ce_support_sessions').select('id,company_id').eq('id',b.sessionId).eq('admin_user_id',user.id).eq('status','active').gt('expires_at',new Date().toISOString()).maybeSingle();
 if(!s)return reply({error:'Sessão expirada'},403);
 const key=Deno.env.get('OPENAI_API_KEY')?.trim();
 if(b.action==='list'){
 const offset=Math.max(0,Math.min(100000,Math.floor(Number(b.offset)||0)));
 const {data,error}=await db.from('products').select('id,name,category,image,images').eq('company_id',s.company_id).order('id').range(offset,offset+199);
 if(error)throw error;
 return reply({products:data,configured:!!key});
 }
 if(b.action.startsWith('batch_'))return await handleBatch(db,s.company_id,key||'',b,reply);
 if(b.action!=='generate')return reply({error:'Ação inválida'},400);
 if(!key)return reply({error:'Configure OPENAI_API_KEY; GROQ_API_KEY não gera imagens.'},503);
 const {data:p,error:pe}=await db.from('products').select('id,name,category,image,images').eq('company_id',s.company_id).eq('id',b.productId).single();
 if(pe||!p)return reply({error:'Produto não encontrado'},404);
 if(p.image||p.images?.length)return reply({skipped:true});
 const res=await fetch('https://api.openai.com/v1/images/generations',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify(imageRequest(p)),signal:AbortSignal.timeout(110000)});
 if(!res.ok){
 const detail=await res.json().catch(()=>({}));
 const safe=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z0-9_.-]{1,100}$/.test(v)?v:'unknown';
 const param=safe(detail.error?.param); const code=safe(detail.error?.code), type=safe(detail.error?.type), requestId=safe(res.headers.get('x-request-id'));
 console.error('admin-product-image OpenAI rejection',JSON.stringify({status:res.status,code,type,param,requestId}));
 return reply({error:`OpenAI HTTP ${res.status}: ${code} (${type})`,provider_status:res.status,provider_code:code,provider_param:param,request_id:requestId},502);
 }
 const payload=await res.json(); const encoded=payload.data?.[0]?.b64_json;
 if(typeof encoded!=='string')return reply({error:'Imagem ausente'},502);
 const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
 const path=`companies/${s.company_id}/product/ai/${p.id}/${crypto.randomUUID()}.webp`;
 const bucket=db.storage.from('marketplace-images');
 const {error:up}=await bucket.upload(path,bytes,{contentType:'image/webp',upsert:false,cacheControl:'31536000'});if(up)throw up;
 const url=bucket.getPublicUrl(path).data.publicUrl;
 let q=db.from('products').update({image:url,images:[url]}).eq('id',p.id).eq('company_id',s.company_id);
 q=p.image===null?q.is('image',null):q.eq('image',p.image);
 q=p.images===null?q.is('images',null):q.eq('images','{}');
 const {data:changed,error:err}=await q.select('id');
 if(err||!changed?.length){await bucket.remove([path]);if(err)throw err;return reply({skipped:true});}
 return reply({success:true,image:url});
 }catch(e){console.error('admin-product-image',e instanceof Error?e.message:'unknown');return reply({error:'Falha no processamento'},500);}
});
