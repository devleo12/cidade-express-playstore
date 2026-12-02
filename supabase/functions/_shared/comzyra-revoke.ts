const encoder=new TextEncoder();
const dec=(v:string)=>Uint8Array.from(atob(v.replaceAll('-','+').replaceAll('_','/')),ch=>ch.charCodeAt(0));
async function key(){const secret=Deno.env.get('EXTERNAL_INTEGRATION_MASTER_KEY')||Deno.env.get('DEVELOPER_WEBHOOK_MASTER_SECRET')||'';if(secret.length<32)throw new Error('Chave mestra de integrações ausente');const hash=await crypto.subtle.digest('SHA-256',encoder.encode('external-integration-v1:'+secret));return await crypto.subtle.importKey('raw',hash,'AES-GCM',false,['decrypt']);}
async function decrypt(ciphertext:string,iv:string){return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:dec(iv)},await key(),dec(ciphertext)));}
export async function revokeComzyraConnection(db:any,companyId:string,reason:string){
 const {data:c}=await db.from('external_integration_connections').select('*').eq('company_id',companyId).eq('provider','comzyra').neq('status','disconnected').maybeSingle();if(!c||(c.access_source&&c.access_source!=='city_express'))return;
 if(!c.external_credential_ciphertext||!c.external_credential_iv){await db.from('external_integration_connections').update({status:'disconnected',disconnected_at:new Date().toISOString(),last_error:reason}).eq('id',c.id);return;}
 const token=await decrypt(c.external_credential_ciphertext,c.external_credential_iv);
 const base=Deno.env.get('COMZYRA_SUPABASE_URL')||'https://tbdkzsjvgaaztjojklux.supabase.co';
 const response=await fetch(base.replace(/\/$/,'')+'/functions/v1/cidade-express-oauth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'revoke',access_key:token}),signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error('Falha ao revogar chave no Comzyra');
 await db.from('external_integration_connections').update({status:'disconnected',disconnected_at:new Date().toISOString(),external_credential_ciphertext:null,external_credential_iv:null,last_error:reason}).eq('id',c.id);
}
export async function extendComzyraEntitlement(db:any,companyId:string,expires_at:string){
 const {data:c}=await db.from('external_integration_connections').select('*').eq('company_id',companyId).eq('provider','comzyra').eq('status','active').maybeSingle();if((c?.access_source&&c.access_source!=='city_express')||!c?.external_credential_ciphertext||!c.external_credential_iv)return;
 const token=await decrypt(c.external_credential_ciphertext,c.external_credential_iv);
 const base=Deno.env.get('COMZYRA_SUPABASE_URL')||'https://tbdkzsjvgaaztjojklux.supabase.co';
 const {data:company,error:companyErr}=await db.from('companies').select('owner_id').eq('id',companyId).maybeSingle();
 if(companyErr||!company?.owner_id)throw new Error('Loja não encontrada para renovar a integração');
 const raw='ces_'+btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
 const rawHash=await crypto.subtle.digest('SHA-256',encoder.encode(raw));
 const ticket_hash=btoa(String.fromCharCode(...new Uint8Array(rawHash))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
 const {error:ticketError}=await db.from('comzyra_sso_tickets').insert({
  ticket_hash,company_id:companyId,owner_id:company.owner_id,expires_at:new Date(Date.now()+60000).toISOString()
 });
 if(ticketError)throw new Error('Falha ao criar comprovação de renovação');
 const response=await fetch(base.replace(/\/$/,'')+'/functions/v1/cidade-express-oauth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'extend',access_key:token,entitlement_expires_at:expires_at,ticket:raw}),signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error('Não foi possível atualizar a vigência Comzyra');
}
