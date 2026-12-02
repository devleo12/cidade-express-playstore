import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { CalendarDays, Check, Copy, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { integrationHubService } from '@/services/integrationHubService';

type Option={id:string;nome:string;ativo:boolean};
type Group={id:string;nome:string;tipo:string;ativo:boolean;items:Option[]};
type Schedule={date:string;weekly:{weekday:number;item_ids:string[]}[];overrides:{service_date:string;item_ids:string[]}[];active_item_ids:string[]};
const DAYS=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
const api=integrationHubService.catalogApi;
export default function ComzyraMixturePlanner({groups}:{groups:Group[]}){
  const mixes=useMemo(()=>groups.filter(g=>g.tipo==='mistura'&&g.ativo),[groups]);
  const [groupId,setGroupId]=useState('');const [active,setActive]=useState<string[]>([]);
  const [week,setWeek]=useState<Record<number,string[]>>({});const [date,setDate]=useState('');
  const [day,setDay]=useState(new Date().getDay());const [busy,setBusy]=useState(false);
  const selected=mixes.find(g=>g.id===groupId);const items=(selected?.items||[]).filter(i=>i.ativo);
  const toggle=(arr:string[],id:string)=>arr.includes(id)?arr.filter(x=>x!==id):[...arr,id];
  const load=useCallback(async()=>{
    if(!groupId)return;setBusy(true);
    try{const r=await api<{data:Schedule}>('/catalog/mixtures/weekly?group_id='+encodeURIComponent(groupId));
      const w:Record<number,string[]>={};r.data.weekly.forEach(x=>w[x.weekday]=x.item_ids);
      setWeek(w);setActive(r.data.active_item_ids);setDate(r.data.date);
    }catch(e){toast.error(e instanceof Error?e.message:'Falha ao carregar misturas')}finally{setBusy(false)}
  },[groupId]);
  useEffect(()=>{if(!groupId&&mixes.length)setGroupId(mixes[0].id)},[mixes,groupId]);
  useEffect(()=>{void load()},[load]);
  const save=async(kind:'today'|'weekly')=>{
    const ids=kind==='today'?active:week[day]||[];
    if(!ids.length){toast.error('Selecione pelo menos uma mistura');return;}setBusy(true);
    try{await api('/catalog/mixtures/'+kind,'PUT',kind==='today'?{group_id:groupId,item_ids:ids,service_date:date}:{group_id:groupId,weekday:day,item_ids:ids});
      const result=await integrationHubService.syncCatalog();
      if(result.failed)toast.warning(`Programação salva, mas ${result.failed} produto(s) precisam de nova sincronização.`);
      else toast.success(kind==='today'?'Misturas de hoje atualizadas e sincronizadas':'Programação semanal salva e sincronizada');
      await load();
    }catch(e){toast.error(e instanceof Error?e.message:'Erro ao salvar')}finally{setBusy(false)}
  };
  const copyToWeek=async()=>{const ids=week[day]||[];if(!ids.length){toast.error('Primeiro selecione misturas para o dia atual');return;}
    setBusy(true);try{for(let i=0;i<7;i++)await api('/catalog/mixtures/weekly','PUT',{group_id:groupId,weekday:i,item_ids:ids});const result=await integrationHubService.syncCatalog();
      if(result.failed)toast.warning(`Semana salva, mas ${result.failed} produto(s) precisam de nova sincronização.`);
      else toast.success('Misturas dos sete dias salvas e sincronizadas');await load();}
    catch(e){toast.error(e instanceof Error?e.message:'Erro ao copiar programação')}finally{setBusy(false)}
  };
  return <Card className="border-emerald-500/30"><CardHeader><CardTitle className="flex items-center gap-2"><CalendarDays size={20}/> Rotina das misturas</CardTitle><CardDescription>Configure uma vez por semana e troque só o cardápio de hoje quando a cozinha precisar. P/M/G: 1 mistura. GG: 2 misturas.</CardDescription></CardHeader><CardContent className="space-y-5">
    {!mixes.length?<div className="rounded-lg border border-dashed p-4 text-sm">Primeiro crie um grupo do tipo <b>Mistura</b> e cadastre proteínas como carne, frango, peixe ou omelete.</div>:<>
      <label className="block text-sm font-semibold">Grupo de misturas<select className="mt-1 h-10 w-full rounded-md border bg-background px-3" value={groupId} onChange={e=>setGroupId(e.target.value)}>{mixes.map(g=><option key={g.id} value={g.id}>{g.nome}</option>)}</select></label>
      <section className="rounded-xl border border-amber-400/40 bg-amber-50/50 p-4 dark:bg-amber-950/10"><h4 className="flex gap-2 items-center font-semibold"><Sun size={18}/> Misturas de hoje — {date||'Hoje'}</h4><p className="mt-1 mb-3 text-xs text-muted-foreground">Esta escolha vale apenas hoje e não altera a semana cadastrada.</p><div className="flex flex-wrap gap-2">{items.map(it=><label key={it.id} className={`rounded-full border px-3 py-2 text-sm cursor-pointer ${active.includes(it.id)?'bg-primary text-primary-foreground':'bg-background'}`}><input type="checkbox" className="sr-only" checked={active.includes(it.id)} onChange={()=>setActive(v=>toggle(v,it.id))}/>{active.includes(it.id)?'✓ ':''}{it.nome}</label>)}</div><Button className="mt-3" disabled={busy||!active.length} onClick={()=>void save('today')}><Check size={16} className="mr-2"/>Salvar misturas de hoje</Button></section>
      <section className="space-y-3"><h4 className="font-semibold">Programação automática da semana</h4><div className="flex flex-wrap gap-2">{DAYS.map((d,i)=><Button key={i} size="sm" variant={day===i?'default':'outline'} onClick={()=>setDay(i)}>{d}</Button>)}</div><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{items.map(it=><label key={it.id} className="flex gap-2 items-center rounded-xl border p-3 text-sm cursor-pointer"><input type="checkbox" checked={(week[day]||[]).includes(it.id)} onChange={()=>setWeek(w=>({...w,[day]:toggle(w[day]||[],it.id)}))}/>{it.nome}</label>)}</div><div className="flex flex-wrap gap-2"><Button disabled={busy||!(week[day]||[]).length} onClick={()=>void save('weekly')}><Check size={16} className="mr-2"/>Salvar {DAYS[day]}</Button><Button variant="outline" disabled={busy} onClick={()=>void copyToWeek()}><Copy size={15} className="mr-2"/>Usar essa seleção a semana inteira</Button></div></section>
    </>}
  </CardContent></Card>;
}
