import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const allow=['https://www.cidadeexpress.com.br','https://cidadeexpress.com.br','capacitor://localhost','https://localhost'];
const headers=(req:Request)=>({'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS',
 ...(allow.includes(req.headers.get('origin')||'')?{'Access-Control-Allow-Origin':req.headers.get('origin')||''}:{})});
const reply=(req:Request,val:unknown,status=200)=>new Response(JSON.stringify(val),{status,headers:{...headers(req),'Content-Type':'application/json'}});
function format(bytes:Uint8Array):{type:string;ext:string}|null{
 if(bytes.length>24&&bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47)return {type:'image/png',ext:'png'};
 if(bytes.length>24&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return {type:'image/jpeg',ext:'jpg'};
 if(bytes.length>24&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP')return {type:'image/webp',ext:'webp'};
 return null;
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:headers(req)});
 if(req.method!=='POST')return reply(req,{error:'Método inválido'},405);
 try{
  const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]||'';
  const db=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}});
  const {data:{user},error:authError}=await db.auth.getUser(token);
  if(authError||!user||user.id!=='dbb81176-8213-4353-a98b-d02689ab54a8'||user.email?.toLowerCase()!=='contato@idenweb.com.br')return reply(req,{error:'Apenas super admin verificado'},403);
  const {data:actor}=await db.from('users').select('user_type').eq('id',user.id).maybeSingle();
  if(actor?.user_type!=='admin')return reply(req,{error:'Acesso negado'},403);
  const form=await req.formData(),sessionId=String(form.get('sessionId')||'');
  if(!/^[0-9a-f-]{36}$/i.test(sessionId))return reply(req,{error:'Sessão inválida'},422);
  const {data:session}=await db.from('ce_support_sessions').select('id,company_id').eq('id',sessionId).eq('admin_user_id',user.id).eq('status','active').gt('expires_at',new Date().toISOString()).maybeSingle();
  if(!session)return reply(req,{error:'Atendimento expirado ou encerrado'},403);
  const file=form.get('file');if(!(file instanceof File)||file.size===0||file.size>8*1024*1024)return reply(req,{error:'Foto inválida ou acima de 8 MB'},413);
  const bytes=new Uint8Array(await file.arrayBuffer());const f=format(bytes);
  if(!f)return reply(req,{error:'Envie JPG, PNG ou WebP (formato verificado)'},415);
  const path=`companies/${session.company_id}/product/support/${crypto.randomUUID()}.${f.ext}`;
  const {error:uploadError}=await db.storage.from('marketplace-images').upload(path,bytes,{contentType:f.type,cacheControl:'31536000',upsert:false});
  if(uploadError)return reply(req,{error:'Falha no armazenamento da foto'},503);
  const url=db.storage.from('marketplace-images').getPublicUrl(path).data.publicUrl;
  await db.from('ce_support_catalog_audit').insert({session_id:session.id,company_id:session.company_id,admin_user_id:user.id,action:'image_upload',after_data:{path,mime:f.type,size:file.size}});
  return reply(req,{success:true,imageUrl:url});
 }catch(e){console.error('admin-store-media',e instanceof Error?e.message:'unknown');return reply(req,{error:'Não foi possível enviar a foto'},500);}
});
