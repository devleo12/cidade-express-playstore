import { SlideToAccept } from '@/components/ui/slide-to-accept';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle, KeyRound, MapPin, Navigation, Package, RefreshCw, ShoppingBag, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { CourierActiveDeliveryCard } from '@/components/CourierActiveDeliveryCard';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth-context';
import { courierService, orderService } from '@/services';
import { type CourierDelivery, getCourierDeliveries } from '@/services/courierDeliveryService';
import { supabase } from '@/integrations/supabase/client';
import { Input } from '@/components/ui/input';

interface AvailableDelivery {
  id: string;
  delivery_fee: number;
  company?: { name: string; address: string } | null;
}
interface ExternalDelivery { id:string; status:string; company_name?:string; pickup_address:string; delivery_address?:string; recipient_name?:string; recipient_phone?:string; route_distance_km:number; route_duration_minutes?:number; quoted_fee:number; product_description:string; quantity:number; package_type:string; package_weight_kg?:number; merchandise_value?:number; merchandise_payment_method?:string; merchandise_payment_status?:string; delivery_fee_payer?:string; delivery_fee_payment_method?:string; }

const money = (value: number) => Number(value || 0).toLocaleString('pt-BR', {
  style: 'currency', currency: 'BRL',
});

export default function DriverDeliveries() {
  const { user } = useAuth();
  const [tab, setTab] = useState<'active' | 'available' | 'completed'>('active');
  const [active, setActive] = useState<CourierDelivery[]>([]);
  const [available, setAvailable] = useState<AvailableDelivery[]>([]);
  const [completed, setCompleted] = useState<CourierDelivery[]>([]);
  const [externalAvailable,setExternalAvailable]=useState<ExternalDelivery[]>([]);
  const [externalActive,setExternalActive]=useState<ExternalDelivery[]>([]);
  const [externalCompleted,setExternalCompleted]=useState<ExternalDelivery[]>([]);
  const [codes,setCodes]=useState<Record<string,string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    try {
      const profile = await courierService.getProfile();
      if (!profile) { setActive([]); setAvailable([]); setCompleted([]); return; }
      if (tab === 'active') { setActive(await getCourierDeliveries(profile.id)); const {data}=await supabase.from('delivery_requests').select('id,status,pickup_address,delivery_address,recipient_name,recipient_phone,route_distance_km,route_duration_minutes,quoted_fee,product_description,quantity,package_type,package_weight_kg,merchandise_value,merchandise_payment_method,merchandise_payment_status,delivery_fee_payer,delivery_fee_payment_method').eq('courier_id',profile.id).in('status',['assigned','picked_up','in_transit']); setExternalActive((data||[]) as ExternalDelivery[]); }
      if (tab === 'completed') { setCompleted(await getCourierDeliveries(profile.id, ['delivered'])); const {data}=await supabase.from('delivery_requests').select('id,status,pickup_address,delivery_address,recipient_name,route_distance_km,quoted_fee,product_description,quantity,package_type').eq('courier_id',profile.id).eq('status','delivered').order('delivered_at',{ascending:false}).limit(50); setExternalCompleted((data||[]) as ExternalDelivery[]); }
      if (tab === 'available') { setAvailable(await courierService.getAvailable()); const {data,error}=await supabase.rpc('ce_available_delivery_requests'); if(error) throw error; setExternalAvailable((data||[]) as ExternalDelivery[]); }
      setError('');
    } catch (loadError) {
      console.error('[DriverDeliveries]', loadError);
      setError('Não foi possível carregar as entregas. Tente atualizar.');
    } finally { setLoading(false); }
  }, [tab]);

  useEffect(() => { if (user?.id) void load(true); }, [user?.id, load]);
  useEffect(() => {
    if (!user?.id) return;
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 30000);
    return () => clearInterval(timer);
  }, [user?.id, load]);
  useEffect(() => {
    if (!user?.id) return;
    let refreshTimer: number | undefined;
    const refresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => { if (!document.hidden) void load(); }, 250);
    };
    const channel = supabase.channel(`driver-deliveries-${user.id}-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_requests' }, refresh)
      .subscribe();
    return () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      void supabase.removeChannel(channel);
    };
  }, [user?.id, load]);
  useEffect(() => {
    const refresh = () => { if (tab === 'available') void load(); };
    window.addEventListener('cidade-express:delivery-available', refresh);
    return () => window.removeEventListener('cidade-express:delivery-available', refresh);
  }, [load, tab]);

  async function accept(orderId: string) {
    setAcceptingId(orderId);
    try {
      await courierService.ensureFreshLocation();
      await orderService.acceptDelivery(orderId);
      window.dispatchEvent(new Event('cidade-express:courier-availability'));
      toast.success('Entrega aceita! Veja os detalhes na aba Ativas.');
      setTab('active');
    } catch (acceptError: any) { toast.error(acceptError.message || 'Não foi possível aceitar a entrega.'); }
    finally { setAcceptingId(null); }
  }

  async function acceptExternal(id:string){setAcceptingId(id);try{await courierService.ensureFreshLocation();const {error}=await supabase.rpc('ce_accept_delivery_request',{p_request_id:id});if(error)throw error;toast.success('Envio aceito. Vá ao endereço de coleta.');setTab('active');}catch(error:any){toast.error(error.message||'Não foi possível aceitar o envio.');}finally{setAcceptingId(null);}}
  async function confirmExternal(item:ExternalDelivery){const code=(codes[item.id]||'').trim();if(!/^\d{6}$/.test(code)){toast.error('Digite o código de 6 dígitos.');return;}const rpc=item.status==='assigned'?'ce_confirm_delivery_request_pickup':'ce_confirm_delivery_request_delivery';const {data,error}=await supabase.rpc(rpc,{p_request_id:item.id,p_code:code});if(error){toast.error(error.message);return;}if(data!==true){toast.error('Código incorreto. Confira com a pessoa responsável.');return;}setCodes(current=>({...current,[item.id]:''}));toast.success(item.status==='assigned'?'Coleta confirmada. Siga para o destinatário.':'Entrega confirmada com segurança.');void load();}
  const maps=(address:string)=>`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;

  return <div className="container space-y-4 py-4 pb-24">
    <div className="flex items-center justify-between">
      <h1 className="text-xl font-bold">Minhas entregas</h1>
      <Button variant="outline" size="sm" onClick={() => load()} aria-label="Atualizar entregas">
        <RefreshCw className="h-4 w-4" />
      </Button>
    </div>
    <div className="flex gap-2 overflow-x-auto">
      {([
        ['active', 'Ativas', Truck], ['available', 'Disponíveis', ShoppingBag], ['completed', 'Concluídas', CheckCircle],
      ] as const).map(([value, label, Icon]) => <Button key={value} size="sm" className="shrink-0"
        variant={tab === value ? 'default' : 'outline'} onClick={() => setTab(value)}>
        <Icon className="mr-1 h-4 w-4" />{label}
      </Button>)}
    </div>
    {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
    {loading ? <p className="py-8 text-center text-sm text-muted-foreground">Carregando entregas...</p>
      : tab === 'active' ? (active.length||externalActive.length) ? <>{externalActive.map(item=><ExternalCard key={item.id} item={item} code={codes[item.id]||''} setCode={value=>setCodes(current=>({...current,[item.id]:value.replace(/\D/g,'').slice(0,6)}))} confirm={()=>confirmExternal(item)} maps={maps}/>) }{active.map(delivery =>
        <CourierActiveDeliveryCard key={delivery.id} delivery={delivery} onChange={() => load()} />)}</>
        : <Empty text="Você não tem entregas em andamento." />
      : tab === 'available' ? (available.filter(delivery => !dismissedIds.has(delivery.id)).length||externalAvailable.filter(item=>!dismissedIds.has(item.id)).length) ? <>{externalAvailable.filter(item=>!dismissedIds.has(item.id)).map(item=><article key={item.id} className="rounded-xl border-2 border-emerald-500/30 bg-card p-4 shadow-sm"><div className="mb-2 flex items-center justify-between"><span className="rounded-full bg-emerald-500/10 px-2 py-1 text-xs font-semibold text-emerald-700">Cidade Express Envios</span><b className="text-primary">{money(item.quoted_fee)}</b></div><h2 className="font-semibold">{item.quantity}x {item.product_description}</h2><p className="mt-1 flex gap-1 text-sm text-muted-foreground"><MapPin className="h-4 w-4 shrink-0"/>Coleta: {item.pickup_address}</p><p className="mt-2 text-sm">{Number(item.route_distance_km||0).toFixed(2)} km · {item.route_duration_minutes?`${item.route_duration_minutes} min`:'tempo a confirmar'}</p><div className="mt-3 space-y-2"><SlideToAccept busy={acceptingId===item.id} label="Deslize para aceitar envio" onAccept={()=>acceptExternal(item.id)}/><Button variant="ghost" className="w-full" onClick={()=>setDismissedIds(prev=>new Set(prev).add(item.id))}>Passar esta oferta</Button></div></article>)}{available.filter(delivery => !dismissedIds.has(delivery.id)).map(delivery => <article key={delivery.id} className="rounded-xl border-2 border-primary/30 bg-card p-4 shadow-sm">
          <h2 className="font-semibold">{delivery.company?.name || 'Estabelecimento'}</h2>
          <p className="mt-1 flex gap-1 text-sm text-muted-foreground"><MapPin className="h-4 w-4 shrink-0" />
            Coleta: {delivery.company?.address || 'Endereço após o aceite'}</p>
          <p className="mt-2 text-sm">Você receberá: <b className="text-lg text-primary">{money(delivery.delivery_fee)}</b></p>
          <div className="mt-3 space-y-2">
            <SlideToAccept busy={acceptingId===delivery.id} onAccept={()=>accept(delivery.id)} />
            <Button variant="ghost" className="w-full" onClick={() => setDismissedIds(prev => new Set(prev).add(delivery.id))}>Passar esta oferta</Button>
          </div>
        </article>)}</> : <Empty text="Não há entregas disponíveis no momento." />
      : (completed.length||externalCompleted.length) ? <>{externalCompleted.map(item=><article key={item.id} className="rounded-xl border bg-card p-4"><span className="text-xs font-semibold text-emerald-700">Cidade Express Envios</span><h2 className="font-semibold">{item.quantity}x {item.product_description}</h2><p className="text-sm text-muted-foreground">Entregue para {item.recipient_name||'destinatário'}</p><p className="mt-2 text-sm">Taxa: <b>{money(item.quoted_fee)}</b></p></article>)}{completed.map(delivery => <article key={delivery.id} className="rounded-xl border bg-card p-4">
          <p className="text-xs text-muted-foreground">#{delivery.id.slice(0, 8)}</p>
          <h2 className="font-semibold">{delivery.company?.name || 'Estabelecimento'}</h2>
          <p className="text-sm text-muted-foreground">Entregue em {[delivery.delivery_city,delivery.delivery_state].filter(Boolean).join('/') || 'cidade não informada'}</p>
          <p className="mt-2 text-sm">Taxa: <b>{money(delivery.delivery_fee)}</b></p>
        </article>)}</> : <Empty text="Você ainda não concluiu entregas." />}
  </div>;
}

function ExternalCard({item,code,setCode,confirm,maps}:{item:ExternalDelivery;code:string;setCode:(v:string)=>void;confirm:()=>void;maps:(a:string)=>string}){const collected=item.status!=='assigned';const address=collected?item.delivery_address:item.pickup_address;return <article className="space-y-3 rounded-xl border-2 border-emerald-500/30 bg-card p-4"><div className="flex items-center justify-between"><span className="rounded-full bg-emerald-500/10 px-2 py-1 text-xs font-semibold text-emerald-700">Envio externo · {collected?'em rota':'coleta'}</span><b>{money(item.quoted_fee)}</b></div><div><h2 className="font-semibold">{item.quantity}x {item.product_description}</h2><p className="text-sm text-muted-foreground">Pacote: {item.package_type}{item.package_weight_kg?` · ${item.package_weight_kg} kg`:''}</p></div>{collected&&<div className="rounded-lg bg-muted p-3 text-sm"><p><b>Destinatário:</b> {item.recipient_name}</p><p><b>Pagamento:</b> {item.merchandise_payment_method==='already_paid'?'produto já pago':'receber no destino'}{Number(item.merchandise_value)>0?` · ${money(Number(item.merchandise_value))}`:''}</p></div>}<a className="flex items-center gap-2 rounded-lg border p-3 text-sm font-medium text-primary" href={maps(address||'')} target="_blank" rel="noreferrer"><Navigation className="h-4 w-4"/>{collected?'Navegar até o destinatário':'Navegar até a coleta'}</a><div className="flex gap-2"><Input inputMode="numeric" placeholder="Código de 6 dígitos" value={code} onChange={e=>setCode(e.target.value)} className="font-mono tracking-widest"/><Button onClick={confirm}><KeyRound className="mr-1 h-4 w-4"/>{collected?'Confirmar entrega':'Confirmar coleta'}</Button></div></article>}

function Empty({ text }: { text: string }) {
  return <div className="rounded-xl border bg-card py-12 text-center text-sm text-muted-foreground">
    <Package className="mx-auto mb-2 h-8 w-8" />{text}
  </div>;
}
