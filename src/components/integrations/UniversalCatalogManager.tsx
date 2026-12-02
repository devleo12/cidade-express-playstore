import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';

type Source = {id:string;name:string;api_url:string;auth_type:string;enabled:boolean;last_sync_at:string|null;last_error:string|null};
const initial = {name:'',api_url:'',auth_type:'bearer',auth_header:'x-api-key',credential:'',items_path:'data',page_param:'page',page_size_param:'limit',page_size:50,sync_interval_minutes:360,mapping:{external_id:'id',name:'name',price:'price',description:'description',category:'category',stock:'stock',image:'image',is_available:'is_available'}};
export default function UniversalCatalogManager(){
 const [sources,setSources]=useState<Source[]>([]);const [form,setForm]=useState(initial);const [busy,setBusy]=useState(false);const [preview,setPreview]=useState<unknown>(null);
 const invoke=async(body:Record<string,unknown>)=>{const {data,error}=await supabase.functions.invoke('universal-catalog',{body});if(error)throw error;if(data?.error)throw new Error(data.error);return data;};
 const load=async()=>{try{setSources((await invoke({action:'list'})).sources||[])}catch(e){toast.error(e instanceof Error?e.message:'Falha ao consultar integrações')}};
 useEffect(()=>{void load()},[]);
 const run=async(fn:()=>Promise<void>)=>{setBusy(true);try{await fn()}catch(e){toast.error(e instanceof Error?e.message:'Falha na integração')}finally{setBusy(false)}};
 return <Card><CardHeader><CardTitle>Importação universal de produtos por API</CardTitle><CardDescription>Conecte a API HTTPS do sistema atual da loja, mapeie os campos e importe o catálogo. Não é necessário usar um ERP específico.</CardDescription></CardHeader><CardContent className="space-y-4">
 <div className="grid gap-3 md:grid-cols-2">
 <label className="text-sm">Nome da conexão<Input value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder="Sistema da minha loja" /></label>
 <label className="text-sm">Endpoint HTTPS de produtos<Input value={form.api_url} onChange={e=>setForm({...form,api_url:e.target.value})} placeholder="https://api.exemplo.com/products" /></label>
 <label className="text-sm">Autenticação<select className="w-full rounded-md border bg-background p-2" value={form.auth_type} onChange={e=>setForm({...form,auth_type:e.target.value})}><option value="bearer">Bearer Token</option><option value="api_key">API Key (header)</option><option value="basic">Basic</option><option value="none">Sem autenticação</option></select></label>
 {form.auth_type!=='none'&&<label className="text-sm">Credencial<Input type="password" autoComplete="off" value={form.credential} onChange={e=>setForm({...form,credential:e.target.value})} placeholder="Token ou usuário:senha" /></label>}
 {form.auth_type==='api_key'&&<label className="text-sm">Nome do header<Input value={form.auth_header} onChange={e=>setForm({...form,auth_header:e.target.value})} /></label>}
 <label className="text-sm">Caminho da lista no JSON<Input value={form.items_path} onChange={e=>setForm({...form,items_path:e.target.value})} placeholder="data.items" /></label>
 <label className="text-sm">Parâmetro de página<Input value={form.page_param} onChange={e=>setForm({...form,page_param:e.target.value})} /></label>
 <label className="text-sm">Parâmetro de tamanho da página<Input value={form.page_size_param} onChange={e=>setForm({...form,page_size_param:e.target.value})} /></label>
 </div>
 <p className="text-sm font-medium">Mapeamento dos campos da API externa</p><div className="grid gap-2 md:grid-cols-3">{Object.entries(form.mapping).map(([key,value])=><label key={key} className="text-xs">{key}<Input value={value} onChange={e=>setForm({...form,mapping:{...form.mapping,[key]:e.target.value}})} /></label>)}</div>
 <Button disabled={busy||!form.name||!form.api_url} onClick={()=>void run(async()=>{await invoke({action:'save',...form});toast.success('Conexão salva. Teste a prévia antes de importar.');setForm(initial);await load()})}>Salvar conexão</Button>
 <div className="space-y-3">{sources.map(s=><div key={s.id} className="rounded-lg border p-3"><p className="font-semibold">{s.name}</p><p className="break-all text-xs text-muted-foreground">{s.api_url}</p><p className="text-xs">Última importação: {s.last_sync_at?new Date(s.last_sync_at).toLocaleString('pt-BR'):'Nunca'} {s.last_error&&` • Erro: ${s.last_error}`}</p><div className="mt-2 flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={()=>void run(async()=>{setPreview((await invoke({action:'preview',id:s.id})).preview);toast.success('Prévia recebida')})}>Testar e visualizar</Button><Button size="sm" disabled={busy} onClick={()=>void run(async()=>{const r=await invoke({action:'sync',id:s.id,pages:5});toast.success(`Importação: ${r.created} novos, ${r.updated} atualizados, ${r.errors} erros`);await load()})}>Importar até 5 páginas</Button><Button size="sm" variant="destructive" disabled={busy} onClick={()=>{if(confirm('Excluir esta conexão? Os produtos já importados permanecerão.'))void run(async()=>{await invoke({action:'delete',id:s.id});await load()})}}>Desconectar</Button></div></div>)}</div>
 {preview!==null&&<div className="space-y-2"><p className="text-sm font-medium">Prévia dos dados mapeados (sem gravação)</p><pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 text-xs">{JSON.stringify(preview,null,2)}</pre></div>}
 <p className="text-xs text-muted-foreground">Importação sob demanda. A sincronização automática ainda não está ativada. A API externa deve fornecer JSON, HTTPS e acesso autorizado.</p>
 </CardContent></Card>;
}
