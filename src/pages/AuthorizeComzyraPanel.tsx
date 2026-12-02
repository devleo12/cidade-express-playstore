import { useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { ShieldCheck, ExternalLink, Loader2 } from "lucide-react";

export default function AuthorizeComzyraPanel(){
 const {user}=useAuth();
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const continueToComzyra=async()=>{
  if(busy)return;
  setBusy(true);setError("");
  try{
   const {data,error:invokeError}=await supabase.functions.invoke("integration-hub",{body:{action:"panel_code"}});
   if(invokeError||!data?.authorizationUrl)throw new Error(data?.error||"Não foi possível autorizar o acesso. Confira se a integração Comzyra está ativa.");
   const url=new URL(data.authorizationUrl);
   if(url.origin!=="https://app.comzyra.com.br"||url.pathname!=="/entrar-cidade-express")throw new Error("Destino de autorização inválido");
   window.location.assign(url.toString());
  }catch(e){setError(e instanceof Error?e.message:"Erro na autorização");setBusy(false);}
 };
 return <div className="min-h-[75vh] flex items-center justify-center p-6"><div className="w-full max-w-lg rounded-2xl border bg-card p-8 text-center space-y-5">
  <ShieldCheck className="h-12 w-12 mx-auto text-primary"/><h1 className="text-2xl font-bold">Acessar meu catálogo Comzyra</h1>
  <p className="text-sm text-muted-foreground">Use a sua conta Cidade Express para gerenciar produtos, categorias, complementos, misturas e programação semanal no Comzyra. Os recursos operacionais permanecem bloqueados.</p>
  <p className="text-sm">Conta conectada: <strong>{user?.email||'Lojista'}</strong></p>
  {error&&<div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
  <Button disabled={busy} onClick={continueToComzyra} className="w-full">{busy?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:<ExternalLink className="mr-2 h-4 w-4"/>}Continuar ao Comzyra</Button>
  <Link className="block text-sm text-muted-foreground underline" to="/business/integrations">Voltar às integrações</Link>
 </div></div>;
}
