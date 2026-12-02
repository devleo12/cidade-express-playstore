import { AdaptiveProductImage } from '@/components/catalog/AdaptiveProductImage';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Camera, Trash2, Pencil, FolderOpen, Check, ClipboardList, ImagePlus, Plus, RefreshCw, Save, Sparkles, UtensilsCrossed, Link2, ArrowRight, Package, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { integrationHubService } from '@/services/integrationHubService';
import ComzyraMixturePlanner from './ComzyraMixturePlanner';

type Category={id:string;nome:string;ordem:number;ativo:boolean};
type Product={id:string;categoria_id?:string|null;nome:string;descricao?:string;preco:number;ativo:boolean;estoque_atual?:number;codigo_externo?:string;imagem_url?:string|null;meal_enabled?:boolean;meal_size?:string|null;meal_mix_group_id?:string|null;upsell_category?:string|null};
type Option={id:string;nome:string;preco:number;ativo:boolean;imagem_url?:string|null};
type Group={id:string;nome:string;tipo:string;min_qtd:number;max_qtd:number;ativo:boolean;items:Option[]};
type DailyMenu={title:string;intro:string;publicUrl:string;expires_at:string};
const api=integrationHubService.catalogApi;
const money=(v:number)=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const number=(v:string)=>Number(String(v).replace(',','.'));
const createBlank=()=>({nome:'',descricao:'',codigo_externo:'',categoria_id:'',preco:'',estoque_atual:'0',imagem_url:'',upsell_category:'refeicao',meal_enabled:false,meal_size:'M',meal_mix_group_id:'',ativo:true});
type Draft=ReturnType<typeof createBlank>;

async function compressImage(file:File):Promise<{base64:string;mime:string;preview:string}>{
  if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Escolha uma imagem JPG, PNG ou WebP.');
  if(file.size>10_000_000)throw new Error('Imagem muito grande (máximo 10 MB antes de compactar).');
  const bitmap=await createImageBitmap(file);const max=1000,scale=Math.min(1,max/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Este navegador não consegue preparar a imagem.');
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
  let quality=.82;let data='';do{data=canvas.toDataURL('image/webp',quality);quality-=.1;}while(data.length>800000&&quality>=.25);
  if(!data.startsWith('data:image/webp;base64,')||data.length>800000)throw new Error('Não foi possível compactar a imagem para envio seguro.');
  return {base64:data.split(',')[1],mime:'image/webp',preview:data};
}

export default function ComzyraCatalogManager(){
  const [tab,setTab]=useState<'catalog'|'categories'|'groups'|'daily'|'schedule'>('catalog');
  const [products,setProducts]=useState<Product[]>([]),[groups,setGroups]=useState<Group[]>([]),[menu,setMenu]=useState<DailyMenu|null>(null);
  const [categories,setCategories]=useState<Category[]>([]),[categoryName,setCategoryName]=useState(''),[editCategoryId,setEditCategoryId]=useState('');
  const [showArchived,setShowArchived]=useState(false);
  const [editingOption,setEditingOption]=useState<{id:string;name:string;price:string}|null>(null);
  const [editingGroup,setEditingGroup]=useState<{id:string;name:string;tipo:string;min:number;max:number}|null>(null);
  const [selected,setSelected]=useState<Product|null>(null),[draft,setDraft]=useState<Draft>(createBlank());
  const [photo,setPhoto]=useState<{base64:string;mime:string;preview:string}|null>(null);
  const [groupIds,setGroupIds]=useState<string[]>([]),[search,setSearch]=useState('');
  const [busy,setBusy]=useState(''),[newGroup,setNewGroup]=useState({nome:'',tipo:'mistura',min_qtd:'0',max_qtd:'2'});
  const [optionDraft,setOptionDraft]=useState<Record<string,{nome:string;preco:string}>>({});
  const [menuIds,setMenuIds]=useState<string[]>([]),[menuTitle,setMenuTitle]=useState('Cardápio do dia'),[menuIntro,setMenuIntro]=useState(''),[menuCover,setMenuCover]=useState('');
  const load=useCallback(async()=>{
    const [p,g,m,c]=await Promise.all([
      api<{data:Product[]}>('/catalog/products?limit=100'),
      api<{data:Group[]}>('/catalog/addon-groups'),
      api<{data:DailyMenu|null}>('/catalog/daily-menu'),
      api<{data:Category[]}>('/catalog/categories')
    ]);
    setProducts(p.data||[]);setGroups(g.data||[]);setMenu(m.data||null);setCategories(c.data||[]);
  },[]);
  useEffect(()=>{load().catch(e=>toast.error(e instanceof Error?e.message:'Não foi possível carregar catálogo'));},[load]);
  const act=async(id:string,fn:()=>Promise<void>)=>{setBusy(id);try{await fn();}catch(e){toast.error(e instanceof Error?e.message:'Erro ao salvar dados');}finally{setBusy('');}};
  const edit=async(p:Product)=>act('open',async()=>{
    const link=await api<{data:{group_ids:string[]}}>(`/catalog/products/${p.id}/addon-groups`);
    setSelected(p);setPhoto(null);setGroupIds(link.data?.group_ids||[]);
    setDraft({nome:p.nome,categoria_id:p.categoria_id||'',descricao:p.descricao||'',preco:String(p.preco),codigo_externo:p.codigo_externo||'',estoque_atual:String(p.estoque_atual??0),imagem_url:p.imagem_url||'',ativo:p.ativo!==false,upsell_category:p.upsell_category||'refeicao',meal_enabled:p.meal_enabled===true,meal_size:p.meal_size||'M',meal_mix_group_id:p.meal_mix_group_id||''});
  });
  const reset=()=>{setSelected(null);setDraft(createBlank());setPhoto(null);setGroupIds([]);};
  const save=()=>act('save',async()=>{
    const price=number(draft.preco),stock=number(draft.estoque_atual);
    if(!draft.nome.trim()||!Number.isFinite(price)||price<0)throw new Error('Informe nome e preço válidos.');
    if(draft.meal_enabled&&(!draft.meal_mix_group_id||!groupIds.includes(draft.meal_mix_group_id)))throw new Error('Selecione e vincule um grupo de Misturas à marmita.');
    const payload={nome:draft.nome.trim(),categoria_id:draft.categoria_id||null,descricao:draft.descricao,preco:price,estoque_atual:stock,ativo:draft.ativo,imagem_url:draft.imagem_url||null,upsell_category:draft.upsell_category,estoque_controlado:false,meal_enabled:draft.meal_enabled,meal_size:draft.meal_enabled?draft.meal_size:null,meal_mix_group_id:draft.meal_enabled?draft.meal_mix_group_id:null};
    let id=selected?.id;
    if(id){await api(`/catalog/products/${id}`,'PATCH',payload);}
    else{
      if(!draft.codigo_externo.trim())throw new Error('Informe o SKU único do produto.');
      const res=await api<{data:{id:string}}>('/catalog/products/new','POST',{...payload,codigo_externo:draft.codigo_externo.trim()});id=res.data.id;
    }
    if(!id)throw new Error('O Comzyra não retornou o identificador do produto.');
    if(draft.categoria_id)await api(`/catalog/products/${id}`,'PATCH',{categoria_id:draft.categoria_id});
    if(photo)await api(`/catalog/products/${id}/image`,'POST',{mime:photo.mime,base64:photo.base64});
    await api(`/catalog/products/${id}/addon-groups`,'PUT',{group_ids:groupIds});
    if(draft.meal_enabled)await api(`/catalog/products/${id}/meal-config`,'PUT',{enabled:true,size:draft.meal_size,mix_group_id:draft.meal_mix_group_id});
    else if(selected?.meal_enabled)await api(`/catalog/products/${id}/meal-config`,'PUT',{enabled:false,size:'M'});
    const result=await integrationHubService.syncCatalog();
    if(result.failed)toast.warning(`Produto salvo. ${result.failed} item(ns) com falha na sincronização.`);
    else toast.success('Produto e complementos salvos no Comzyra e Cidade Express.');
    reset();await load();
  });
  const createGroup=()=>act('new-group',async()=>{
    if(!newGroup.nome.trim())throw new Error('Dê um nome ao grupo.');
    const min=newGroup.tipo==='mistura'?0:Number(newGroup.min_qtd),max=newGroup.tipo==='mistura'?2:Number(newGroup.max_qtd);
    if(!Number.isInteger(min)||!Number.isInteger(max)||max<min||max<1)throw new Error('Confira as quantidades mínimas e máximas.');
    await api('/catalog/addon-groups','POST',{nome:newGroup.nome,tipo:newGroup.tipo,min_qtd:min,max_qtd:max,multipla_escolha:max>1});
    setNewGroup({nome:'',tipo:'mistura',min_qtd:'0',max_qtd:'2'});await load();toast.success('Grupo criado. Cadastre as opções e vincule aos produtos.');
  });
  const removeProduct=(product:Product)=>act('remove-product',async()=>{
    if(!confirm(`Remover "${product.nome}" das vendas? A marmita/produto ficará inativo, mas os pedidos anteriores continuam registrados.`))return;
    await api(`/catalog/products/${product.id}`,'DELETE');
    await integrationHubService.syncCatalog();
    toast.success('Produto removido da venda e sincronizado.');reset();await load();
  });
  const restoreProduct=(product:Product)=>act('restore-product',async()=>{
    await api(`/catalog/products/${product.id}`,'PATCH',{ativo:true});
    await integrationHubService.syncCatalog();toast.success('Produto reativado.');reset();await load();
  });
  const restoreGroup=(g:Group)=>act('restore-group',async()=>{
    await api(`/catalog/addon-groups/${g.id}`,'PATCH',{ativo:true});await load();toast.success('Grupo reativado.');
  });
  const restoreCategory=(c:Category)=>act('restore-category',async()=>{
    await api(`/catalog/categories/${c.id}`,'PATCH',{ativo:true});await load();toast.success('Categoria reativada.');
  });
  const saveCategory=()=>act('category',async()=>{
    if(!categoryName.trim())throw new Error('Informe o nome da categoria');
    if(editCategoryId)await api(`/catalog/categories/${editCategoryId}`,'PATCH',{nome:categoryName.trim()});
    else await api('/catalog/categories','POST',{nome:categoryName.trim()});
    setCategoryName('');setEditCategoryId('');await load();toast.success('Categoria salva.');
  });
  const removeCategory=(c:Category)=>act('remove-category',async()=>{
    if(!confirm(`Remover categoria "${c.nome}"? Categorias com produtos serão arquivadas para preservar as referências.`))return;
    const r=await api<{ok:boolean;archived?:boolean}>(`/catalog/categories/${c.id}`,'DELETE');
    toast.success(r.archived?'Categoria arquivada porque possui produtos':'Categoria excluída');await load();
  });
  const saveGroupEdit=(g:Group)=>act('edit-group',async()=>{
    if(!editingGroup||!editingGroup.name.trim())throw new Error('Nome do grupo obrigatório');
    const mix=editingGroup.tipo==='mistura';
    await api(`/catalog/addon-groups/${g.id}`,'PATCH',{nome:editingGroup.name.trim(),tipo:editingGroup.tipo,min_qtd:mix?0:editingGroup.min,max_qtd:mix?2:editingGroup.max,multipla_escolha:mix||editingGroup.max>1});
    setEditingGroup(null);await load();toast.success('Grupo atualizado.');
  });
  const saveOptionEdit=(option:Option)=>act('edit-option',async()=>{
    if(!editingOption||!editingOption.name.trim()||number(editingOption.price)<0)throw new Error('Informe nome e valor válidos');
    await api(`/catalog/addon-items/${option.id}`,'PATCH',{nome:editingOption.name.trim(),preco:number(editingOption.price)});
    setEditingOption(null);await load();toast.success('Mistura/complemento atualizado.');
  });
  const removeGroup=(group:Group)=>act('remove-group',async()=>{
    if(!confirm(`Remover grupo "${group.nome}"? Se estiver vinculado a um produto, será arquivado para preservar os pedidos.`))return;
    const result=await api<{ok:boolean;archived:boolean}>(`/catalog/addon-groups/${group.id}`,'DELETE');
    toast.success(result.archived?'Grupo arquivado':'Grupo excluído');await load();
  });
  const removeOption=(group:Group,option:Option)=>act('remove-option',async()=>{
    if(!confirm(`Remover "${option.nome}" das escolhas ativas? O histórico dos pedidos será mantido.`))return;
    await api(`/catalog/addon-items/${option.id}`,'DELETE');
    toast.success('Opção removida do cardápio ativo');await load();
  });
  const addOption=(group:Group)=>act('option-'+group.id,async()=>{
    const item=optionDraft[group.id]||{nome:'',preco:'0'},price=number(item.preco);
    if(!item.nome.trim()||!Number.isFinite(price)||price<0)throw new Error('Informe opção e preço válidos.');
    await api(`/catalog/addon-groups/${group.id}/items`,'POST',{nome:item.nome.trim(),preco:price});
    setOptionDraft(x=>({...x,[group.id]:{nome:'',preco:'0'}}));await load();toast.success('Opção adicionada.');
  });
  const available=useMemo(()=>products.filter(p=>(showArchived||p.ativo)&&p.nome.toLowerCase().includes(search.toLowerCase())),[products,search,showArchived]);
  const groupType=(g:Group)=>({mistura:'Mistura',acompanhamento:'Acompanhamento',salada:'Salada',adicional:'Adicional',tamanho:'Tamanho'} as Record<string,string>)[g.tipo]||g.tipo;
  return <div className="space-y-5">
    <div className="rounded-2xl border bg-gradient-to-br from-emerald-950 to-slate-950 px-5 py-6 text-white shadow-sm">
      <div className="flex items-start justify-between gap-4"><div><div className="flex items-center gap-2 text-emerald-300 text-xs tracking-widest uppercase font-semibold"><UtensilsCrossed size={15}/> Comzyra dentro do Cidade Express</div><h2 className="mt-2 text-2xl font-bold">Central de cardápio e vendas</h2><p className="mt-1 text-sm text-white/75">Cadastre tudo uma vez, configure a marmita e publique na vitrine. Os dados pertencem ao seu estabelecimento.</p></div><Badge className="bg-emerald-500 text-white">Conexão segura</Badge></div>
      <div className="mt-5 grid grid-cols-3 gap-3">{[{title:'Produtos',value:products.length},{title:'Grupos',value:groups.length},{title:'Marmitas',value:products.filter(p=>p.meal_enabled).length}].map(k=><div key={k.title} className="rounded-xl bg-white/10 p-3"><div className="text-xl font-semibold">{k.value}</div><div className="text-xs text-white/70">{k.title}</div></div>)}</div>
    </div>
    <div className="flex flex-wrap gap-2">{([{key:'catalog',label:'Produtos e fotos',icon:Package},{key:'categories',label:'Categorias',icon:FolderOpen},{key:'groups',label:'Misturas e complementos',icon:Settings2},{key:'daily',label:'Cardápio do dia',icon:ClipboardList},{key:'schedule',label:'Misturas da semana',icon:Settings2}] as const).map(t=><Button key={t.key} size="sm" variant={tab===t.key?'default':'outline'} onClick={()=>setTab(t.key)}><t.icon className="mr-2 h-4 w-4"/>{t.label}</Button>)}<Button size="sm" variant="ghost" onClick={()=>void act('refresh',load)} disabled={!!busy}><RefreshCw size={16} className={busy?'animate-spin':''}/></Button></div>
    {tab==='schedule'&&<ComzyraMixturePlanner groups={groups}/>}
    {tab==='categories'&&<Card><CardHeader><CardTitle className="flex gap-2 items-center"><FolderOpen size={20}/> Organizar categorias</CardTitle><CardDescription>Crie, renomeie ou remova categorias do Comzyra. Se houver produtos vinculados, a categoria é arquivada para preservar os históricos.</CardDescription></CardHeader><CardContent className="space-y-4">
      <div className="flex flex-wrap gap-2"><Input className="flex-1 min-w-[220px]" placeholder="Ex.: Marmitas, Bebidas, Sobremesas" value={categoryName} onChange={e=>setCategoryName(e.target.value)}/><Button disabled={!!busy||!categoryName.trim()} onClick={()=>void saveCategory()}><Save size={15} className="mr-2"/>{editCategoryId?'Salvar nome':'Criar categoria'}</Button>{!!editCategoryId&&<Button variant="outline" onClick={()=>{setEditCategoryId('');setCategoryName('')}}>Cancelar</Button>}</div>
      <div className="grid gap-2 md:grid-cols-2">{categories.map(c=><div key={c.id} className="flex items-center gap-2 rounded-xl border p-3"><div className="flex-1 min-w-0"><div className="font-semibold truncate">{c.nome}</div><p className="text-xs text-muted-foreground">{c.ativo?'Ativa':'Arquivada'}</p></div><Button size="icon" variant="outline" title="Renomear" disabled={!!busy} onClick={()=>{setEditCategoryId(c.id);setCategoryName(c.nome)}}><Pencil size={15}/></Button>{!c.ativo&&<Button size="sm" variant="outline" disabled={!!busy} onClick={()=>void restoreCategory(c)}>Reativar</Button>}<Button size="icon" variant="destructive" title="Excluir categoria" disabled={!!busy} onClick={()=>void removeCategory(c)}><Trash2 size={15}/></Button></div>)}</div>
    </CardContent></Card>}
    {tab==='catalog'&&<div className="grid gap-5 lg:grid-cols-[minmax(240px,0.9fr)_minmax(0,1.4fr)]">
      <Card><CardHeader><CardTitle className="text-lg">Seus produtos</CardTitle><CardDescription>Selecione um item para editar ou crie um novo.</CardDescription></CardHeader><CardContent className="space-y-3"><div className="flex gap-2"><Input placeholder="Buscar por nome" value={search} onChange={e=>setSearch(e.target.value)}/><Button size="icon" variant="outline" title="Novo produto" onClick={reset}><Plus size={16}/></Button></div><label className="flex gap-2 items-center text-xs text-muted-foreground"><input type="checkbox" checked={showArchived} onChange={e=>setShowArchived(e.target.checked)}/>Mostrar itens arquivados</label><div className="max-h-[650px] overflow-y-auto space-y-1">{available.map(p=><button key={p.id} type="button" onClick={()=>void edit(p)} className={`flex w-full items-center gap-3 rounded-xl border p-2 text-left transition hover:border-primary/50 ${selected?.id===p.id?'bg-primary/5 border-primary':''}`}><div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-secondary">{p.imagem_url?<AdaptiveProductImage src={p.imagem_url} alt={p.nome} />:<ImagePlus className="m-3" size={20}/>}</div><div className="min-w-0 flex-1"><div className={`truncate font-semibold text-sm ${!p.ativo?'line-through opacity-60':''}`}>{p.nome}</div><div className="flex gap-2 text-xs text-muted-foreground"><span>{money(p.preco)}</span>{p.meal_enabled&&<Badge variant="secondary">Marmita {p.meal_size}</Badge>}</div></div><ArrowRight size={16} className="text-muted-foreground"/></button>)}{!available.length&&<p className="py-8 text-center text-sm text-muted-foreground">Nenhum produto encontrado.</p>}</div></CardContent></Card>
      <Card><CardHeader><CardTitle className="text-lg">{selected?'Editar produto':'Cadastrar novo produto'}</CardTitle><CardDescription>Foto, descrição, preço, disponibilidade manual, acompanhamentos e misturas no mesmo cadastro. Restaurantes não dependem de saldo de estoque no Cidade Express.</CardDescription></CardHeader><CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[150px_1fr]"><div className="rounded-xl border border-dashed overflow-hidden bg-secondary/30 min-h-36 flex items-center justify-center">{photo?.preview||draft.imagem_url?<AdaptiveProductImage className="h-40" alt="Prévia da imagem do produto" src={photo?.preview||draft.imagem_url}/>:<div className="text-center text-muted-foreground text-xs"><Camera className="mx-auto mb-2"/>Sem foto</div>}</div><div className="space-y-2"><label className="text-sm font-semibold">Foto do produto</label><Input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Enviar foto do produto" onChange={e=>{const file=e.target.files?.[0];if(file)void compressImage(file).then(setPhoto).catch(err=>toast.error(err.message));}}/><p className="text-xs text-muted-foreground">Envie JPG, PNG ou WebP. A imagem é otimizada no navegador antes do upload.</p><Input value={draft.imagem_url} onChange={e=>setDraft({...draft,imagem_url:e.target.value})} placeholder="Ou informe uma URL HTTPS" /></div></div>
        <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm space-y-1">Nome<Input value={draft.nome} onChange={e=>setDraft({...draft,nome:e.target.value})} placeholder="Ex.: Marmita grande" /></label><label className="text-sm space-y-1">SKU / código interno<Input disabled={!!selected} value={draft.codigo_externo} onChange={e=>setDraft({...draft,codigo_externo:e.target.value})} placeholder="Ex.: MARM-G" /></label></div>
        <label className="block space-y-1 text-sm">Categoria do produto<select className="h-10 w-full rounded-md border bg-background px-3" value={draft.categoria_id} onChange={e=>setDraft({...draft,categoria_id:e.target.value})}><option value="">Sem categoria</option>{categories.filter(c=>c.ativo).map(c=><option key={c.id} value={c.id}>{c.nome}</option>)}</select><p className="text-xs text-muted-foreground">Cadastre ou renomeie categorias na aba “Categorias”.</p></label>
        <label className="block space-y-1 text-sm">Descrição<Textarea rows={3} value={draft.descricao} onChange={e=>setDraft({...draft,descricao:e.target.value})} placeholder="O que acompanha este produto?"/></label>
        <div className="grid gap-3 sm:grid-cols-3"><label className="text-sm space-y-1">Preço (R$)<Input type="number" min="0" step="0.01" value={draft.preco} onChange={e=>setDraft({...draft,preco:e.target.value})}/></label><div className="rounded-lg border bg-muted/30 p-2 text-xs text-muted-foreground">Sem estoque obrigatório. Use <b>Disponível</b> ou <b>Indisponível</b> para pausar a venda.</div><label className="text-sm space-y-1">Categoria de venda<select value={draft.upsell_category} onChange={e=>setDraft({...draft,upsell_category:e.target.value})} className="h-10 w-full rounded-md border bg-background px-2"><option value="refeicao">Refeição</option><option value="bebida">Bebida</option><option value="sobremesa">Sobremesa</option><option value="acompanhamento">Acompanhamento</option><option value="outros">Outros</option></select></label></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.ativo} onChange={e=>setDraft({...draft,ativo:e.target.checked})}/> Disponível para venda</label>
        <div className="space-y-3 rounded-xl border border-amber-400/40 bg-amber-50/50 p-4 dark:bg-amber-950/10"><label className="flex items-center justify-between gap-3"><div><div className="font-bold">Montagem de marmita</div><p className="text-xs text-muted-foreground">Obrigatoriedade validada na escolha das misturas.</p></div><input type="checkbox" checked={draft.meal_enabled} onChange={e=>setDraft({...draft,meal_enabled:e.target.checked})}/></label>{draft.meal_enabled&&<div className="grid gap-3 sm:grid-cols-2"><label className="text-sm space-y-1">Tamanho<select className="h-10 w-full rounded-md border bg-background px-2" value={draft.meal_size} onChange={e=>setDraft({...draft,meal_size:e.target.value})}>{['P','M','G','GG'].map(v=><option key={v} value={v}>{v} — {v==='GG'?'2 misturas':'1 mistura'}</option>)}</select></label><label className="text-sm space-y-1">Grupo das misturas<select className="h-10 w-full rounded-md border bg-background px-2" value={draft.meal_mix_group_id} onChange={e=>{const id=e.target.value;setDraft({...draft,meal_mix_group_id:id});if(id)setGroupIds(ids=>ids.includes(id)?ids:[...ids,id]);}}><option value="">Selecione</option>{groups.filter(g=>g.tipo==='mistura'&&g.ativo).map(g=><option key={g.id} value={g.id}>{g.nome}</option>)}</select></label><div className="sm:col-span-2 text-sm rounded-lg bg-background/80 p-3">Para {draft.meal_size==='GG'?'GG':'P, M ou G'}, o cliente deve selecionar <b>{draft.meal_size==='GG'?'exatamente 2 misturas':'exatamente 1 mistura'}</b>.</div></div>}</div>
        <div className="space-y-2"><div className="font-semibold text-sm">Vincular acompanhamentos, saladas, misturas e adicionais</div>{!groups.length?<p className="text-sm text-muted-foreground">Você ainda não cadastrou grupos. Use a aba “Misturas e complementos”.</p>:<div className="grid gap-2 sm:grid-cols-2">{groups.map(g=><label key={g.id} className="flex gap-2 items-center rounded-lg border p-2 text-sm"><input type="checkbox" checked={groupIds.includes(g.id)} onChange={e=>setGroupIds(ids=>e.target.checked?[...ids,g.id]:ids.filter(x=>x!==g.id))}/><span>{g.nome}</span><Badge variant="outline" className="ml-auto text-[10px]">{groupType(g)}</Badge></label>)}</div>}</div>
        <Button disabled={!!busy} className="w-full" onClick={save}><Save className="mr-2 h-4 w-4"/>{busy==='save'?'Salvando...':selected?'Salvar alterações e sincronizar':'Criar produto e sincronizar'}</Button>{selected&&<div className="flex flex-wrap gap-2">{selected.ativo?<Button variant="destructive" disabled={!!busy} onClick={()=>void removeProduct(selected)}><Trash2 size={15} className="mr-2"/>Excluir produto / marmita</Button>:<Button variant="outline" disabled={!!busy} onClick={()=>void restoreProduct(selected)}>Reativar produto arquivado</Button>}</div>}
      </CardContent></Card>
    </div>}
    {tab==='groups'&&<div className="space-y-4"><Card><CardHeader><CardTitle className="text-lg">Criar grupo de escolhas</CardTitle><CardDescription>1. Escolha o tipo de grupo. 2. Cadastre as opções (frango, carne, arroz, salada). 3. Vincule às marmitas. Para misturas, abra a aba “Misturas da semana” para montar os dias. P/M/G exigem 1 mistura, GG exige 2.</CardDescription></CardHeader><CardContent className="space-y-3"><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{([{id:'mistura',title:'🍗 Misturas',detail:'Proteínas da marmita'},{id:'acompanhamento',title:'🍚 Acompanhamentos',detail:'Arroz, feijão e farofa'},{id:'salada',title:'🥗 Saladas',detail:'Itens frios'},{id:'adicional',title:'➕ Extras',detail:'Opcionais e acréscimos'}] as const).map(x=><button key={x.id} type="button" className={`rounded-xl border p-3 text-left ${newGroup.tipo===x.id?'border-primary bg-primary/10':'hover:bg-muted'}`} onClick={()=>setNewGroup({...newGroup,tipo:x.id})}><div className="font-semibold">{x.title}</div><div className="text-xs text-muted-foreground">{x.detail}</div></button>)}</div><div className="flex flex-wrap gap-2 items-end"><label className="flex-1 min-w-[200px] text-sm">Nome do grupo<Input value={newGroup.nome} onChange={e=>setNewGroup({...newGroup,nome:e.target.value})} placeholder={newGroup.tipo==='mistura'?'Ex.: Misturas da marmita':'Ex.: Acompanhamentos'}/></label><Button disabled={!!busy} onClick={createGroup}><Plus className="mr-2 h-4 w-4"/>Criar grupo</Button></div>{newGroup.tipo==='mistura'?<p className="rounded-lg border bg-muted/30 p-3 text-sm">Regra automática: marmita <b>P, M ou G = 1 mistura</b>; <b>GG = 2 misturas</b>. Você não precisa definir mínimos e máximos.</p>:<div className="grid grid-cols-2 gap-3 max-w-sm"><label className="text-sm">Mínimo de escolhas<Input type="number" min="0" value={newGroup.min_qtd} onChange={e=>setNewGroup({...newGroup,min_qtd:e.target.value})}/></label><label className="text-sm">Máximo de escolhas<Input type="number" min="1" value={newGroup.max_qtd} onChange={e=>setNewGroup({...newGroup,max_qtd:e.target.value})}/></label></div>}</CardContent></Card>
      <div className="grid gap-4 md:grid-cols-2">{groups.map(g=>{const d=optionDraft[g.id]||{nome:'',preco:'0'};return <Card key={g.id}><CardHeader><div className="flex items-center justify-between"><CardTitle className="text-base">{g.nome}</CardTitle><div className="flex gap-2 items-center"><Badge variant="secondary">{groupType(g)}</Badge>{!g.ativo&&<Button size="sm" variant="outline" disabled={!!busy} onClick={()=>void restoreGroup(g)}>Reativar</Button>}<Button size="sm" variant="destructive" disabled={!!busy} onClick={()=>void removeGroup(g)}>Excluir</Button></div></div><CardDescription>{g.items?.filter(x=>x.ativo).length||0} opções disponíveis {g.tipo==='mistura'?'· tamanho da marmita define a escolha':`· mínimo ${g.min_qtd}, máximo ${g.max_qtd}`}</CardDescription><Button variant="outline" size="sm" disabled={!!busy} onClick={()=>setEditingGroup({id:g.id,name:g.nome,tipo:g.tipo,min:g.min_qtd,max:g.max_qtd})}><Pencil size={14} className="mr-1"/>Editar grupo</Button></CardHeader><CardContent className="space-y-3">{editingGroup?.id===g.id&&<div className="rounded-xl border bg-muted/30 p-3 space-y-2"><Input value={editingGroup.name} onChange={e=>setEditingGroup({...editingGroup,name:e.target.value})}/>{editingGroup.tipo!=='mistura'&&<div className="flex gap-2"><Input aria-label="Mínimo" type="number" min="0" value={editingGroup.min} onChange={e=>setEditingGroup({...editingGroup,min:Number(e.target.value)})}/><Input aria-label="Máximo" type="number" min="1" value={editingGroup.max} onChange={e=>setEditingGroup({...editingGroup,max:Number(e.target.value)})}/></div>}<div className="flex gap-2"><Button size="sm" onClick={()=>void saveGroupEdit(g)}>Salvar</Button><Button size="sm" variant="outline" onClick={()=>setEditingGroup(null)}>Cancelar</Button></div></div>}<div className="space-y-2">{g.items?.map(o=><div key={o.id} className="flex justify-between items-center gap-2 rounded-lg bg-muted/50 p-2 text-sm">{editingOption?.id===o.id?<div className="flex-1 grid gap-1 sm:grid-cols-2"><Input aria-label="Nome da opção" value={editingOption.name} onChange={e=>setEditingOption({...editingOption,name:e.target.value})}/><Input aria-label="Preço da opção" type="number" min="0" step="0.01" value={editingOption.price} onChange={e=>setEditingOption({...editingOption,price:e.target.value})}/></div>:<span className={`flex-1 ${o.ativo?'':'line-through opacity-60'}`}>{o.nome} — {money(o.preco)}</span>}{editingOption?.id===o.id?<><Button size="sm" onClick={()=>void saveOptionEdit(o)}>Salvar</Button><Button variant="outline" size="sm" onClick={()=>setEditingOption(null)}>Cancelar</Button></>:<Button size="sm" variant="outline" onClick={()=>setEditingOption({id:o.id,name:o.nome,price:String(o.preco)})}><Pencil size={14}/></Button>}<Button size="sm" variant="ghost" disabled={!!busy} onClick={()=>void act('opt',async()=>{await api(`/catalog/addon-items/${o.id}`,'PATCH',{ativo:!o.ativo});await load();})}>{o.ativo?'Desativar':'Ativar'}</Button><Button size="sm" variant="destructive" disabled={!!busy} onClick={()=>void removeOption(g,o)}>Remover</Button></div>)}</div><div className="flex gap-2"><Input aria-label={'Nova opção em '+g.nome} placeholder="Opção (ex.: Frango grelhado)" value={d.nome} onChange={e=>setOptionDraft(x=>({...x,[g.id]:{...d,nome:e.target.value}}))}/><Input aria-label={'Preço da opção em '+g.nome} className="max-w-24" placeholder="R$" type="number" min="0" step="0.01" value={d.preco} onChange={e=>setOptionDraft(x=>({...x,[g.id]:{...d,preco:e.target.value}}))}/><Button size="icon" onClick={()=>void addOption(g)} disabled={!!busy}><Plus size={16}/></Button></div></CardContent></Card>})}</div>
    </div>}
    {tab==='daily'&&<Card><CardHeader><CardTitle>Cardápio público do dia</CardTitle><CardDescription>Crie uma seleção de produtos e compartilhe um link com duração de 24 horas.</CardDescription></CardHeader><CardContent className="space-y-4"><Input aria-label="Título do cardápio" value={menuTitle} onChange={e=>setMenuTitle(e.target.value)}/><div className="grid max-h-52 overflow-auto gap-2 sm:grid-cols-2">{products.filter(p=>p.ativo).map(p=><label key={p.id} className="flex gap-2 items-center rounded-lg border p-2 text-sm"><input type="checkbox" checked={menuIds.includes(p.id)} onChange={e=>setMenuIds(ids=>e.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))}/>{p.nome}<span className="ml-auto font-semibold">{money(p.preco)}</span></label>)}</div><Textarea placeholder="Texto promocional do cardápio" value={menuIntro} onChange={e=>setMenuIntro(e.target.value)}/><Input placeholder="URL de foto de capa (opcional)" value={menuCover} onChange={e=>setMenuCover(e.target.value)}/><div className="flex flex-wrap gap-2"><Button disabled={!!busy||!menuIds.length} variant="outline" onClick={()=>void act('ai',async()=>{const result=await api<{data:{intro:string}}>('/catalog/daily-menu/ai','POST',{product_ids:menuIds});setMenuIntro(result.data.intro);toast.success('Texto sugerido: revise antes de publicar.');})}><Sparkles className="mr-2 h-4 w-4"/>Sugerir texto</Button><Button disabled={!!busy||!menuIds.length} onClick={()=>void act('publish',async()=>{const r=await api<{data:DailyMenu}>('/catalog/daily-menu','POST',{product_ids:menuIds,title:menuTitle,intro:menuIntro,hero_url:menuCover});setMenu(r.data);toast.success('Cardápio publicado.');})}><Check className="mr-2 h-4 w-4"/>Publicar</Button></div>{menu?.publicUrl&&<div className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/30 p-3"><a href={menu.publicUrl} className="min-w-0 flex-1 break-all text-sm underline" target="_blank" rel="noreferrer">{menu.publicUrl}</a><Button variant="outline" size="sm" onClick={()=>void navigator.clipboard.writeText(menu.publicUrl).then(()=>toast.success('Link copiado'))}><Link2 size={15} className="mr-2"/>Copiar</Button></div>}</CardContent></Card>}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-sm"><div><b>Publicar atualizações no Cidade Express</b><p className="text-muted-foreground text-xs">Itens de outras lojas e produtos manuais não serão alterados.</p></div><Button variant="outline" disabled={!!busy} onClick={()=>void act('sync',async()=>{const r=await integrationHubService.syncCatalog();if(r.failed)toast.warning(`${r.failed} item(ns) com falha. ${r.errors?.[0]||''}`);else toast.success(`${r.created} novos, ${r.updated} atualizados e ${r.unchanged} inalterados.`);})}><RefreshCw size={15} className="mr-2"/>Sincronizar agora</Button></div>
  </div>;
}
