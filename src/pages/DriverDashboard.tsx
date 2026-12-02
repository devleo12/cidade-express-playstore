import { SlideToAccept } from '@/components/ui/slide-to-accept';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, DollarSign, Locate, MapPin, Navigation, Package, Power, Star, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { CourierActiveDeliveryCard } from '@/components/CourierActiveDeliveryCard';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth-context';
import {
  COURIER_AVAILABILITY_LABELS, type CourierApprovalStatus, type CourierAvailabilityStatus,
} from '@/lib/courier-status';
import type { Courier } from '@/lib/types';
import { courierService, orderService } from '@/services';
import { type CourierDelivery, getCourierDeliveries } from '@/services/courierDeliveryService';

interface AvailableDelivery {
  id: string;
  delivery_fee: number;
  company?: { name: string; address: string; city?: string; state?: string } | null;
}

const money = (value: number) => Number(value || 0).toLocaleString('pt-BR', {
  style: 'currency', currency: 'BRL',
});

export default function DriverDashboard() {
  const { user } = useAuth();
  const [courier, setCourier] = useState<Courier | null>(null);
  const [approval, setApproval] = useState<CourierApprovalStatus>('pendente');
  const [courierStatus, setCourierStatus] = useState<CourierAvailabilityStatus>('offline');
  const [active, setActive] = useState<CourierDelivery[]>([]);
  const [available, setAvailable] = useState<AvailableDelivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const [routePlan,setRoutePlan]=useState<Array<{order_id:string;distance_km:number;travel_minutes:number}>>([]);
  const [routeBusy,setRouteBusy]=useState(false);

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    try {
      const profile = await courierService.getProfile();
      setCourier(profile);
      if (!profile) return;
      setApproval(['pendente', 'aprovado', 'bloqueado'].includes(profile.approval_status)
        ? profile.approval_status as CourierApprovalStatus : 'pendente');
      const availability = ['offline', 'online', 'busy'].includes(profile.availability_status)
        ? profile.availability_status as CourierAvailabilityStatus : 'offline';
      setCourierStatus(availability);
      const assigned = await getCourierDeliveries(profile.id);
      setActive(assigned);
      setAvailable(availability === 'online' ? await courierService.getAvailable() : []);
      const metrics = await courierService.getDashboardMetrics();
      setCourier(prev => prev ? { ...prev, ...metrics } : prev);
      setLoadError('');
    } catch (error) {
      console.error('[DriverDashboard] Falha ao carregar entregas:', error);
      setLoadError('Não foi possível carregar as entregas. Toque em Atualizar para tentar novamente.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (user?.id) void load(true); }, [user?.id, load]);
  useEffect(() => {
    if (!user?.id) return;
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 30000);
    return () => clearInterval(timer);
  }, [user?.id, load]);
  useEffect(() => {
    const refresh = () => { void load(); };
    window.addEventListener('cidade-express:delivery-available', refresh);
    return () => window.removeEventListener('cidade-express:delivery-available', refresh);
  }, [load]);
  async function prepareRoute() {
    const collected=active.filter(d=>d.status==='picked_up');
    if(!collected.length)return toast.warning('Colete pelo menos um pedido antes de sair para entrega.');
    setRouteBusy(true);
    try {
      await courierService.ensureFreshLocation();
      const {data,error}=await supabase.functions.invoke('plan-collected-route',{body:{order_ids:collected.map(d=>d.id)}});
      if(error||!data?.success)throw Error(data?.message||'Não foi possível calcular a rota.');
      setRoutePlan(data.route);
    }catch(e:any){toast.error(e.message||'Erro na roteirização.');}
    finally{setRouteBusy(false);}
  }
  async function startRoute() {
    if(!routePlan.length)return;
    setRouteBusy(true);
    try{
      const {data,error}=await supabase.rpc('ce_start_collected_route',{p_order_ids:routePlan.map(x=>x.order_id)});
      if(error||!data?.success)throw Error(data?.message||'Não foi possível registrar a saída.');
      toast.success('Saída para entrega registrada!');setRoutePlan([]);await load();
    }catch(e:any){toast.error(e.message||'Não foi possível iniciar a rota.');}
    finally{setRouteBusy(false);}
  }
  async function toggleOnline() {
    if (active.length) return toast.error('Conclua as entregas ativas antes de ficar offline.');
    try {
      const next = courierStatus === 'online' ? 'offline' : 'online';
      if (next === 'online') await courierService.ensureFreshLocation();
      await courierService.setAvailability(next);
      window.dispatchEvent(new Event('cidade-express:courier-availability'));
      await load();
    } catch (error: any) { toast.error(error.message || 'Não foi possível alterar a disponibilidade.'); }
  }

  async function accept(orderId: string) {
    setAcceptingId(orderId);
    try {
      await courierService.ensureFreshLocation();
      await orderService.acceptDelivery(orderId);
      window.dispatchEvent(new Event('cidade-express:courier-availability'));
      toast.success('Entrega aceita! Confira a coleta e a rota abaixo.');
      await load();
    } catch (error: any) { toast.error(error.message || 'Não foi possível aceitar a entrega.'); }
    finally { setAcceptingId(null); }
  }

  if (loading) return <div className="container space-y-3 py-6"><Skeleton className="h-12" /><Skeleton className="h-44" /><Skeleton className="h-28" /></div>;
  if (!courier) return <div className="container py-12 text-center space-y-3">
    <AlertCircle className="mx-auto h-10 w-10 text-primary" /><h2 className="font-semibold">Cadastro incompleto</h2>
    <p>Complete seu cadastro para receber entregas.</p><Button asChild><Link to="/profile">Completar perfil</Link></Button>
  </div>;
  if (approval !== 'aprovado') return <div className="container py-12 text-center space-y-3">
    <AlertCircle className="mx-auto h-10 w-10 text-primary" />
    <h2 className="font-semibold">{approval === 'bloqueado' ? 'Cadastro bloqueado' : 'Aguardando aprovação'}</h2>
    <p>{approval === 'bloqueado' ? courier.rejection_reason || 'Revise seus documentos.' : 'A análise pode levar até 3 dias úteis após o envio dos documentos.'}</p>
    <Button asChild><Link to="/driver/documents">Ver documentação</Link></Button>
  </div>;

  const online = courierStatus === 'online';
  const busy = courierStatus === 'busy';
  return <div className="container space-y-5 py-4 pb-24">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h1 className="text-xl font-bold">Painel do Entregador</h1>
        <p className="text-sm text-muted-foreground">{COURIER_AVAILABILITY_LABELS[courierStatus]}</p></div>
      <Button variant="outline" onClick={() => load()}>Atualizar</Button>
    </div>
    {loadError && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{loadError}</p>}

    {!busy && active.length === 0 && <Button className="w-full" variant={online ? 'outline' : 'default'} onClick={toggleOnline}>
      <Power className="mr-2 h-4 w-4" />{online ? 'Ficar offline' : 'Ficar online'}
    </Button>}
    {(online || busy) && <div className="flex items-center gap-2 rounded-lg border bg-card p-3 text-sm">
      <Locate className="h-4 w-4 text-primary" />
      <span className="flex-1">{(courier as any).location_updated_at &&
        Date.now() - new Date((courier as any).location_updated_at).getTime() < 120000
        ? 'Localização recente compartilhada com a operação' : 'Aguardando localização recente. Mantenha o GPS e o portal abertos.'}</span>
      <Button variant="link" className="h-auto p-0" loadingLabel="Atualizando..."
        onClick={() => courierService.ensureFreshLocation().then(() => load()).catch((e) => toast.error(e.message))}>Atualizar GPS</Button>
    </div>}

    {active.some(x=>x.status==='picked_up') && <section className="rounded-xl border bg-card p-4 space-y-3">
      <h2 className="font-semibold">Saída para entrega · Múltiplos pedidos</h2>
      <p className="text-xs text-muted-foreground">Otimize as paradas pelas ruas com os pedidos coletados e localização GPS atualizada. A ordem sugerida não é garantia de menor tempo global.</p>
      <Button onClick={()=>void prepareRoute()} disabled={routeBusy} className="w-full">{routeBusy?'Calculando…':'Calcular melhor sequência de entregas'}</Button>
      {routePlan.length>0 && <div className="space-y-2">
        {routePlan.map((stop,index)=><div key={stop.order_id} className="rounded border p-2 text-sm">{index+1}ª parada: Pedido #{stop.order_id.slice(0,8)} · {stop.distance_km.toFixed(1)} km · aprox. {stop.travel_minutes} min desde parada anterior</div>)}
        <Button onClick={()=>void startRoute()} disabled={routeBusy} className="w-full">Sair para entrega</Button>
      </div>}
    </section>}
    <section className="space-y-3">
      <div className="flex items-center justify-between"><h2 className="font-semibold">Entregas ativas ({active.length})</h2>
        <Link to="/driver/deliveries" className="text-xs text-primary underline">Ver todas</Link></div>
      {active.length === 0 ? <div className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
        Nenhuma entrega em andamento.
      </div> : active.map(delivery => <CourierActiveDeliveryCard key={delivery.id} delivery={delivery} onChange={() => load()} />)}
    </section>

    <div className="grid grid-cols-3 gap-2">
      {[{ icon: Truck, label: 'Entregas', value: String(courier.totalDeliveries || 0) },
        { icon: DollarSign, label: 'Hoje', value: money(courier.todayEarnings || 0) },
        { icon: Star, label: 'Avaliação', value: Number(courier.rating || 0).toFixed(1) }].map(metric =>
        <div key={metric.label} className="rounded-lg bg-secondary p-3 text-center">
          <metric.icon className="mx-auto mb-1 h-4 w-4 text-primary" />
          <p className="font-semibold">{metric.value}</p><p className="text-xs text-muted-foreground">{metric.label}</p>
        </div>)}
    </div>

    {online && <section className="space-y-2">
      <h2 className="font-semibold">Entregas disponíveis ({available.filter(order => !dismissedIds.has(order.id)).length})</h2>
      {available.filter(order => !dismissedIds.has(order.id)).length === 0 ? <p className="rounded-lg border p-5 text-center text-sm text-muted-foreground">Nenhuma oferta no momento.</p>
        : available.filter(order => !dismissedIds.has(order.id)).map(order => <div key={order.id} className="rounded-xl border-2 border-primary/30 bg-card p-4 shadow-sm">
          <p className="font-medium">{order.company?.name || 'Estabelecimento'}</p>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-3 w-3" />
            Coleta: {order.company?.address || 'Endereço após o aceite'}</p>
          <p className="mt-2 text-sm">Você receberá: <b className="text-lg text-primary">{money(order.delivery_fee)}</b></p>
          <div className="mt-3 space-y-2">
            <SlideToAccept busy={acceptingId===order.id} onAccept={()=>accept(order.id)} />
            <Button variant="ghost" className="w-full" size="sm" onClick={() => setDismissedIds(prev => new Set(prev).add(order.id))}>Passar esta oferta</Button>
          </div>
        </div>)}
    </section>}
    {!online && !busy && active.length === 0 && <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
      <Package className="mx-auto mb-2 h-8 w-8" />Fique online para receber entregas.
    </div>}
  </div>;
}
