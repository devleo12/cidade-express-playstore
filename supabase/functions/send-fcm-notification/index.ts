// Supabase Database Webhook -> Firebase Cloud Messaging HTTP v1.
// This endpoint is server-to-server ONLY. Never expose secrets to client code.
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const enc=new TextEncoder();
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
const b64url=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_ROUTE=/^\/(?:support(?:\/[0-9a-f-]{36})?|messages(?:\?thread=[0-9a-f-]{36})?|team\/whatsapp(?:\?conversation=[0-9a-f-]{36})?|returns|business\/returns|admin\/returns|wallet|profile|orders(?:\/[0-9a-f-]{36})?|business\/orders(?:\/[0-9a-f-]{36})?|business\/integrations|admin\/orders(?:\/[0-9a-f-]{36})?|driver\/deliveries|support\/developer)$/i;
function ctEqual(a:string,b:string){if(!a||!b||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
function objectData(value:unknown):Record<string,unknown>{
 if(value&&typeof value==='object'&&!Array.isArray(value))return value as Record<string,unknown>;
 if(typeof value==='string')try{const parsed=JSON.parse(value);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))return parsed;}catch{/* invalid legacy data */}
 return {};
}
function pickId(data:Record<string,unknown>,...keys:string[]){for(const key of keys){const value=data[key];if(typeof value==='string'&&UUID.test(value))return value;}return ''}
function notificationRoute(typeValue:unknown,data:Record<string,unknown>,role:string){
 const type=String(typeValue||'').toLowerCase();
 const threadId=pickId(data,'threadId','thread_id');
 const ticketId=pickId(data,'ticketId','ticket_id','supportTicketId','support_ticket_id');
 const orderId=pickId(data,'orderId','order_id','pedidoId','pedido_id');
 const conversationId=pickId(data,'conversationId','conversation_id');
 if(type.includes('whatsapp'))return conversationId?`/team/whatsapp?conversation=${encodeURIComponent(conversationId)}`:'/team/whatsapp';
 if(threadId)return `/messages?thread=${encodeURIComponent(threadId)}`;
 if(ticketId)return `/support/${ticketId}`;
 if(type.includes('developer_api'))return '/support/developer';
 if(type.includes('support')||type.includes('ticket'))return '/support';
 if(type==='delivery_available')return '/driver/deliveries';
 if(type.includes('chat')||type.includes('message')){if(role==='courier'&&orderId)return '/driver/deliveries';if(role==='admin'&&orderId)return `/admin/orders/${orderId}`;return '/messages';}
 if(orderId){if(role==='company')return `/business/orders/${orderId}`;if(role==='admin')return `/admin/orders/${orderId}`;if(role==='courier')return '/driver/deliveries';return `/orders/${orderId}`;}
 if(type.includes('withdrawal'))return '/wallet';
 if(type.includes('order'))return role==='company'?'/business/orders':role==='admin'?'/admin/orders':'/orders';
 if(type.includes('delivery'))return role==='courier'?'/driver/deliveries':role==='company'?'/business/orders':'/orders';
 if(type.includes('payment'))return role==='company'?'/wallet':'/orders';
 const explicit=typeof data.route==='string'?data.route:'';
 return SAFE_ROUTE.test(explicit)?explicit:'';
}
async function oauthToken(sa:{client_email:string,private_key:string,token_uri?:string}){
 const now=Math.floor(Date.now()/1000), head=b64url(enc.encode(JSON.stringify({alg:'RS256',typ:'JWT'})));
 const payload=b64url(enc.encode(JSON.stringify({iss:sa.client_email,scope:'https://www.googleapis.com/auth/firebase.messaging',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3300})));
 const der=Uint8Array.from(atob(sa.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'')),c=>c.charCodeAt(0));
 const key=await crypto.subtle.importKey('pkcs8',der,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
 const signature=new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,enc.encode(`${head}.${payload}`)));
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:`${head}.${payload}.${b64url(signature)}`}),signal:AbortSignal.timeout(9000)});
 if(!r.ok)throw new Error('FCM_OAUTH_FAILED');const d=await r.json();if(!d.access_token)throw new Error('FCM_OAUTH_MISSING');return String(d.access_token);
}
serve(async req=>{
 if(req.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
 const expected=Deno.env.get('CE_FCM_WEBHOOK_SECRET')||'';
 if(!ctEqual(req.headers.get('x-ce-fcm-secret')||'',expected))return json({error:'UNAUTHORIZED'},401);
 const svc=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),url=Deno.env.get('SUPABASE_URL');
 const raw=Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON');
 if(!svc||!url||!raw)return json({error:'NOT_CONFIGURED'},503);
 let record:any;try{const v=await req.json();record=v.record ?? v;}catch{return json({error:'INVALID_JSON'},400)}
 const id=record?.id,userId=record?.user_id;
 if(typeof id!=='string'||typeof userId!=='string')return json({error:'INVALID_NOTIFICATION'},400);
 const db=createClient(url,svc,{auth:{persistSession:false}});
 // Re-read from DB, rather than trusting the webhook body or its recipient.
 const {data:n,error:nErr}=await db.from('notifications').select('id,user_id,title,message,type,data').eq('id',id).eq('user_id',userId).maybeSingle();
 if(nErr||!n)return json({error:'NOTIFICATION_NOT_FOUND'},404);
 const {data:recipient}=await db.from('users').select('user_type').eq('id',userId).maybeSingle();
 const {data:tokens,error:tErr}=await db.from('fcm_device_tokens').select('id,token').eq('user_id',userId).eq('enabled',true).eq('platform','android').limit(20);
 if(tErr)return json({error:'TOKENS_UNAVAILABLE'},503);
 if(!tokens?.length)return json({ok:true,sent:0,reason:'NO_ACTIVE_TOKENS'});
 let account:any;try{account=JSON.parse(raw)}catch{return json({error:'INVALID_SERVICE_ACCOUNT'},503)}
 if(account.type!=='service_account'||!account.project_id||!account.private_key||!account.client_email)return json({error:'INVALID_SERVICE_ACCOUNT'},503);
 let token:string;try{token=await oauthToken(account)}catch(e){console.error('FCM oauth',String(e));return json({error:'FCM_AUTH_ERROR'},503)}
 const title=String(n.title||'Cidade Express').slice(0,120), body=String(n.message||'Você recebeu uma atualização').slice(0,250);
 const data=objectData(n.data),type=String(n.type||'general'),role=String(recipient?.user_type||'');
 const orderId=pickId(data,'orderId','order_id','pedidoId','pedido_id');
 const ticketId=pickId(data,'ticketId','ticket_id','supportTicketId','support_ticket_id');
 const threadId=pickId(data,'threadId','thread_id');
 const conversationId=pickId(data,'conversationId','conversation_id');
 const route=notificationRoute(type,data,role);
 const soundKey=(()=>{
  const t=type.toLowerCase(),r=role.toLowerCase();
  if(r==='courier'||r==='entregador'||t==='delivery_available')return 'courier_delivery';
  if(r!=='company'&&r!=='empresa'&&r!=='store')return 'customer_notification';
  if(t==='chat_message'||t.includes('message'))return 'store_message';
  if(t.includes('cancel')||t.includes('refund'))return 'store_order_cancelled';
  if(t.includes('delivered')||t.includes('completed'))return 'store_order_completed';
  if(t==='order_received'||t==='new_order'||t==='payment_received'||t==='payment_confirmed')return 'store_new_order';
  return 'store_order_updated';
 })();
 const messageData:Record<string,string>={notificationId:n.id,type,soundKey};
 if(route)messageData.route=route;if(orderId)messageData.orderId=orderId;if(ticketId)messageData.ticketId=ticketId;if(threadId)messageData.threadId=threadId;if(conversationId)messageData.conversationId=conversationId;
 let sent=0,failed=0;
 for(const target of tokens){
  const payload={message:{token:target.token,notification:{title,body},data:messageData,android:{notification:{icon:'ic_notification',color:'#EF9F27',channel_id:'cidade_express_avisos'}}}};
  try{
   const r=await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(9000)});
   if(r.ok){sent++;continue}
   const error=await r.json().catch(()=>({}));const s=JSON.stringify(error);
   if(r.status===404||s.includes('UNREGISTERED'))await db.from('fcm_device_tokens').update({enabled:false}).eq('id',target.id);
   failed++;console.error('FCM rejected message',{status:r.status,tokenId:target.id});
  }catch(e){failed++;console.error('FCM request failed',String(e))}
 }
 return json({ok:failed===0,sent,failed},failed?502:200);
});
