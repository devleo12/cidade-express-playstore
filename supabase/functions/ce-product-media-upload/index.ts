import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const origins=['https://www.cidadeexpress.com.br','https://cidadeexpress.com.br','capacitor://localhost','https://localhost'];
const cors=(req:Request)=>({'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS',...(origins.includes(req.headers.get('origin')||'')?{'Access-Control-Allow-Origin':req.headers.get('origin')||''}:{})});
const respond=(req:Request,body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors(req),'Content-Type':'application/json','Cache-Control':'no-store'}});
function sniff(b:Uint8Array){
 const str=(a:number,n:number)=>String.fromCharCode(...b.slice(a,a+n));
 if(b.length>24&&b[0]===0x89&&str(1,3)==='PNG')return {mime:'image/png',ext:'png',kind:'image',max:8_000_000};
 if(b.length>24&&b[0]===0xff&&b[1]===0xd8&&b[2]===0xff)return {mime:'image/jpeg',ext:'jpg',kind:'image',max:8_000_000};
 if(b.length>30&&str(0,4)==='RIFF'&&str(8,4)==='WEBP')return {mime:'image/webp',ext:'webp',kind:'image',max:8_000_000};
 if(b.length>16&&str(4,4)==='ftyp'&&str(8,4)==='qt  ')return {mime:'video/quicktime',ext:'mov',kind:'video',max:24_000_000};
 if(b.length>16&&str(4,4)==='ftyp'&&['isom','iso2','mp41','mp42','avc1','M4V '].includes(str(8,4)))return {mime:'video/mp4',ext:'mp4',kind:'video',max:24_000_000};
 if(b.length>8&&b[0]===0x1a&&b[1]===0x45&&b[2]===0xdf&&b[3]===0xa3)return {mime:'video/webm',ext:'webm',kind:'video',max:24_000_000};
 return null;
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors(req)});
 if(req.method!=='POST')return respond(req,{error:'Método inválido'},405);
 try{
 const jwt=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]||'';
 const db=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false}});
 const {data:{user},error}=await db.auth.getUser(jwt);
 if(error||!user)return respond(req,{error:'Sessão inválida'},401);
 const f=await req.formData(),companyId=String(f.get('companyId')||''),sessionId=String(f.get('sessionId')||'');
 if(!/^[0-9a-f-]{36}$/i.test(companyId))return respond(req,{error:'Loja inválida'},422);
 const {data:company}=await db.from('companies').select('id,owner_id').eq('id',companyId).maybeSingle();
 if(!company)return respond(req,{error:'Loja não encontrada'},404);
 const owner=company.owner_id===user.id;
 let support=false;
 if(!owner&&/^[0-9a-f-]{36}$/i.test(sessionId)&&user.id==='dbb81176-8213-4353-a98b-d02689ab54a8'){
   const {data:s}=await db.from('ce_support_sessions').select('id').eq('id',sessionId).eq('company_id',companyId).eq('admin_user_id',user.id).eq('status','active').gt('expires_at',new Date().toISOString()).maybeSingle();
   support=!!s;
 }
 if(!owner&&!support)return respond(req,{error:'Sem permissão para esta loja'},403);
 const file=f.get('file');
 if(!(file instanceof File)||!file.size||file.size>24_000_000)return respond(req,{error:'Arquivo ausente ou maior que 24 MB'},413);
 const b=new Uint8Array(await file.arrayBuffer()),info=sniff(b);
 if(!info||file.size>info.max)return respond(req,{error:'Formato inválido ou limite excedido (foto 8 MB; vídeo 24 MB).'},415);
 const bucket=info.kind==='video'?'ce-market-media':'marketplace-images';
 const path=info.kind==='video'?companyId+'/products/'+crypto.randomUUID()+'.'+info.ext:'companies/'+companyId+'/product/gallery/'+crypto.randomUUID()+'.'+info.ext;
 const {error:uploadError}=await db.storage.from(bucket).upload(path,b,{contentType:info.mime,upsert:false,cacheControl:'31536000'});
 if(uploadError){console.error('product media upload failed',uploadError.message);return respond(req,{error:'Falha ao armazenar mídia'},503);}
 const url=db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
 if(support)await db.from('ce_support_catalog_audit').insert({session_id:sessionId,company_id:companyId,admin_user_id:user.id,action:'image_upload',after_data:{path,bucket,kind:info.kind,size:file.size}});
 return respond(req,{success:true,url,type:info.kind,bytes:file.size});
 }catch(err){console.error('ce-product-media-upload',err instanceof Error?err.message:'error');return respond(req,{error:'Não foi possível enviar a mídia'},500);}
});
