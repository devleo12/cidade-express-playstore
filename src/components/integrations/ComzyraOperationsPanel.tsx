import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { integrationHubService } from '@/services/integrationHubService';

type Order={id:string;numero_pedido:number;status:string;total:number;created_at:string;status_operacional?:string};
type Product={id:string;nome:string;preco:number;ativo:boolean};
const op=integrationHubService.operationsApi;
const money=(n:number)=>Number(n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
export default function ComzyraOperationsPanel(){
 const [orders,setOrders]=useState<Order[]>([]);const [products,setProducts]=useState<Product[]>([]);const [busy,setBusy]=useState(false);
 const [productId,setProductId]=useState('');const [qty,setQty]=useState(1);
 const [requestId,setRequestId]=useState(()=>crypto.randomUUID());
 const reload=async()=>{const [o,p]=await Promise.all([op<{data:Order[]}>('/orders'),integrationHubService.catalogApi<{data:Product[]}>('/catalog/products?limit=100')]);setOrders(o.data||[]);setProducts((p.data||[]).filter(x=>x.ativo));};
 useEffect(()=>{reload().catch(e=>toast.error(e.message));},[]);
 const perform=async(fn:()=>Promise<void>)=>{setBusy(true);try{await fn();}catch(e){toast.error(e instanceof Error?e.message:'Falha no Comzyra');}finally{setBusy(false);}};
 const create=()=>perform(async()=>{
   if(!productId||qty<1||qty>99)throw new Error('Escolha um produto e uma quantidade válida');
   await op('/orders','POST',{tipo_entrega:'retirada',itens:[{produto_id:productId,quantidade:qty}]},requestId);
   setRequestId(crypto.randomUUID());setProductId('');setQty(1);await reload();toast.success('Pedido registrado no Comzyra. Aguardando pagamento.');
 });
 const update=(order:Order,status:string)=>perform(async()=>{
   await op(`/orders/${order.id}/status`,'PATCH',{status});await reload();toast.success('Status operacional atualizado');
 });
 return <Card><CardHeader><CardTitle>Pedidos, PDV e preparo — Comzyra</CardTitle><CardDescription>Acompanhe pedidos e registre lançamentos de balcão sem sair do Cidade Express. O registro não cobra o cliente nem confirma pagamento automaticamente.</CardDescription></CardHeader><CardContent className="space-y-4">
   <div className="rounded-xl border p-3 space-y-2"><b>Registrar pedido de balcão</b><div className="grid gap-2 md:grid-cols-[1fr_100px_auto]"><select aria-label="Produto" className="rounded-md border bg-background p-2 text-sm" value={productId} onChange={e=>setProductId(e.target.value)}><option value="">Selecione o produto</option>{products.map(p=><option key={p.id} value={p.id}>{p.nome} — {money(p.preco)}</option>)}</select><Input type="number" aria-label="Quantidade" min="1" max="99" value={qty} onChange={e=>setQty(Number(e.target.value))}/><Button disabled={busy||!productId} onClick={create}>Criar pedido</Button></div><p className="text-xs text-muted-foreground">Pedido é criado com status aguardando pagamento. O pagamento deve ser confirmado pelo provedor autorizado antes de iniciar o preparo.</p></div>
   <div className="flex items-center justify-between"><b>Pedidos recentes</b><Button variant="outline" size="sm" disabled={busy} onClick={()=>void perform(reload)}>Atualizar</Button></div>
   {orders.length===0?<p className="text-sm text-muted-foreground">Nenhum pedido retornado pela API.</p>:<div className="space-y-2">{orders.map(o=><div key={o.id} className="rounded-lg border p-3 flex flex-wrap items-center gap-2 justify-between"><div><p className="font-semibold">Pedido #{o.numero_pedido}</p><p className="text-xs text-muted-foreground">{o.status} · {money(o.total)} · {new Date(o.created_at).toLocaleString('pt-BR')}</p></div><div className="flex gap-2">{o.status==='pago'&&<Button disabled={busy} size="sm" variant="outline" onClick={()=>void update(o,'em_preparo')}>Iniciar preparo</Button>}{o.status==='em_preparo'&&<Button disabled={busy} size="sm" variant="outline" onClick={()=>void update(o,'pronto')}>Marcar pronto</Button>}{o.status==='pronto'&&<Button disabled={busy} size="sm" variant="outline" onClick={()=>void update(o,'finalizado')}>Finalizar</Button>}</div></div>)}</div>}
   <p className="text-xs text-muted-foreground">O painel visual inclui gestão de catálogo e operações essenciais. Para equivalência integral com todos os módulos do PDV e KDS (caixa, impressoras, mesas e terminais), ainda será necessária uma expansão da API e homologação por módulo.</p>
 </CardContent></Card>;
}
