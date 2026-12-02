import {serve} from 'https://deno.land/std@0.190.0/http/server.ts';
serve(()=>new Response(JSON.stringify({success:false,code:'LEGACY_ASAAS_WITHDRAWAL_DISABLED',error:'Saque Asaas desativado. Use o fluxo AbacatePay aprovado pelo administrador.'}),{status:410,headers:{'Content-Type':'application/json'}}));
