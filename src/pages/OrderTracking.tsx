import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Package, Clock, CheckCircle, XCircle, Truck, Store,
  MapPin, Phone, ChevronLeft, ShieldCheck, KeyRound,
  Copy, Star, Loader2, RefreshCw, CalendarDays
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { toast } from 'sonner';
import { OrderChat } from '@/components/OrderChat';
import { CourierRouteTracking } from '@/components/CourierRouteTracking';
import { SafeImage } from '@/components/SafeImage';

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: any; step: number }> = {
  pending:           { label: 'Aguardando pagamento', color: 'text-warning',     icon: Clock,        step: 0 },
  paid:              { label: 'Pagamento confirmado',  color: 'text-info',        icon: CheckCircle,  step: 1 },
  accepted_by_store: { label: 'Pedido aceito',         color: 'text-primary',     icon: Store,        step: 2 },
  preparing:         { label: 'Em preparo',            color: 'text-primary',     icon: Package,      step: 3 },
  waiting_courier:   { label: 'Aguardando entregador', color: 'text-warning',     icon: Clock,        step: 4 },
  on_delivery:       { label: 'Entregador a caminho',  color: 'text-primary',     icon: Truck,        step: 4 },
  picked_up:         { label: 'Saiu para entrega',     color: 'text-primary',     icon: Truck,        step: 5 },
  delivered:         { label: 'Entregue!',             color: 'text-success',     icon: CheckCircle,  step: 6 },
  cancelled:         { label: 'Cancelado',             color: 'text-destructive', icon: XCircle,      step: -1 },
};

const STEPS = [
  { label: 'Pago',      icon: CheckCircle },
  { label: 'Aceito',    icon: Store       },
  { label: 'Em preparo',icon: Package     },
  { label: 'Entregador',icon: Truck       },
  { label: 'Coletado', icon: Truck       },
  { label: 'Entregue',  icon: CheckCircle },
];

function formatPrice(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function OrderTracking() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, role } = useAuth();
  const [order, setOrder]               = useState<any>(null);
  const [paymentDetails,setPaymentDetails]=useState<{amount:number;method:string}|null>(null);
  const [isLoading, setIsLoading]       = useState(true);
  const [deliveryCode, setDeliveryCode] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const channelRef = useRef<any>(null);

  const loadOrder = useCallback(async () => {
    if (!id) return;
    let query = supabase
      .from('orders')
      .select(`
        id, client_id, company_id, courier_id, store_delivery, status, total_price, delivery_fee,
        delivery_address, delivery_city, delivery_state, delivery_latitude, delivery_longitude, payment_method, payment_status,
        notes, cancellation_reason, cancelled_by, cancelled_at, fulfillment_type,
        scheduled_start_at, scheduled_end_at, created_at, updated_at,
        company:order_companies(id, name, logo_url, phone, address, latitude, longitude),
        items:order_items(id, quantity, price, product:products(name, image))
      `)
      .eq('id', id);
    if (role === 'client') query = query.eq('client_id', user?.id ?? '');
    const { data, error } = await query.single();

    if (error || !data) {
      if (error) console.error('[OrderTracking] Falha ao carregar pedido:', { code: error.code, message: error.message, details: error.details, hint: error.hint });
      if (error?.code === 'PGRST116') navigate(role === 'admin' ? '/admin/orders' : '/orders');
      else if (error?.code === '42501') toast.error('Sem permissão para consultar um ou mais campos deste pedido.');
      else toast.error('Não foi possível atualizar o pedido. Tentaremos novamente.');
      setIsLoading(false);
      return;
    }

    // courier_id referencia couriers.id; o telefone/nome vêm do usuário ligado.
    let courierUser = null;
    if (data.courier_id) {
      const { data: cu } = await supabase.from('order_couriers').select('name,phone').eq('id', data.courier_id).maybeSingle();
      courierUser = cu;
    }

    setOrder({ ...data, courier_user: courierUser });
    const {data:paidRecord}=await supabase.from('payments').select('amount,payment_method').eq('order_id',id).maybeSingle();
    setPaymentDetails(paidRecord?{amount:Number(paidRecord.amount),method:paidRecord.payment_method}:null);

    // Buscar delivery_code se disponível
    if (['on_delivery', 'picked_up'].includes(data.status)) {
      // O código é protegido por coluna/RPC; nunca fazer SELECT direto.
      const { data: code } = await supabase.rpc('get_order_code', { p_order_id: id, p_kind: 'delivery' });
      setDeliveryCode(typeof code === 'string' && code ? code : null);
    } else setDeliveryCode(null);

    setIsLoading(false);
  }, [id, navigate, role, user?.id]);

  useEffect(() => {
    loadOrder();

    // Realtime: atualizar ao mudar status
    channelRef.current = supabase
      .channel(`order-tracking-${id}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${id}`
      }, () => loadOrder())
      .subscribe();

    const interval = window.setInterval(() => { if (!document.hidden) void loadOrder(); }, 15000);
    const onFocus = () => { if (document.visibilityState === 'visible') void loadOrder(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      if (channelRef.current) supabase.removeChannel(channelRef.current);
    };
  }, [id, loadOrder]);

  const handleCancel = async () => {
    if (!order || !['pending', 'paid', 'accepted_by_store'].includes(order.status)) {
      toast.error('Não é possível cancelar neste momento');
      return;
    }
    setIsCancelling(true);
    const { data, error } = await supabase.functions.invoke('cancel-order', {
      body: { orderId: id, reason: 'Cancelado pelo cliente' },
    });
    if (error || !data?.success) toast.error(data?.error || error?.message || 'Erro ao cancelar');
    else { toast.success('Pedido cancelado'); await loadOrder(); }
    setIsCancelling(false);
  };

  if (isLoading) return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );

  if (!order) return null;

  const cfg     = STATUS_CONFIG[order.status] || STATUS_CONFIG.pending;
  const steps = order.store_delivery
    ? [STEPS[0], STEPS[1], STEPS[2], { label: 'Saiu para entrega', icon: Truck }, STEPS[5]]
    : STEPS;
  const step = order.store_delivery && cfg.step >= 5 ? cfg.step - 1 : cfg.step;
  const active  = ['on_delivery', 'picked_up', 'delivered'].includes(order.status);
  const done    = order.status === 'delivered';
  const cancelled = order.status === 'cancelled';

  return (
    <div className="mx-auto max-w-lg px-4 py-6 space-y-4">

      {/* Header */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" className="shrink-0 h-9 w-9" onClick={() => navigate('/orders')}>
          <ChevronLeft className="h-5 w-5" />
        </Button>
        <div>
          <h1 className="text-base font-bold leading-tight">Pedido #{id?.slice(0, 8).toUpperCase()}</h1>
          <p className={`text-xs font-medium ${cfg.color}`}>{cfg.label}</p>
          {order.store_delivery && <p className="text-xs text-muted-foreground">Entrega pela equipe da loja</p>}
        </div>
        <Button variant="ghost" size="icon" className="ml-auto h-8 w-8" onClick={loadOrder}>
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {/* Pagamento pendente: nunca deixar o cliente preso apenas no acompanhamento. */}
      {role === 'client' && order.status === 'pending' && order.payment_status !== 'paid' && (
        <Card className="border-warning/40 bg-warning/5">
          <CardContent className="p-4 space-y-3">
            <div>
              <p className="font-semibold text-sm">Pagamento pendente</p>
              <p className="text-xs text-muted-foreground">Conclua o pagamento para liberar o pedido para a loja.</p>
            </div>
            <Button className="w-full btn-brand" onClick={() => navigate(`/payment/${order.id}`)}>
              Ir para pagamento
            </Button>
          </CardContent>
        </Card>
      )}

      {order.fulfillment_type === 'service' && order.scheduled_start_at && (
        <Card className="border-primary/30 bg-primary/5">
          <CardContent className="flex items-center gap-3 p-4">
            <CalendarDays className="h-6 w-6 text-primary" />
            <div>
              <p className="text-xs text-muted-foreground">Atendimento agendado</p>
              <p className="font-semibold">{new Date(order.scheduled_start_at).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Sao_Paulo' })}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Progress steps */}
      {!cancelled && (
        <Card>
          <CardContent className="pt-5 pb-4">
            <div className="flex items-center justify-between">
              {steps.map((s, i) => {
                const isActive   = i === step - 1;
                const isComplete = i < step - 1 || done;
                return (
                  <div key={i} className="flex flex-1 flex-col items-center gap-1">
                    <div className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                      isComplete ? 'bg-success text-success-foreground' :
                      isActive   ? 'bg-primary text-primary-foreground animate-pulse' :
                                   'bg-secondary text-muted-foreground'
                    }`}>
                      <s.icon className="h-3.5 w-3.5" />
                    </div>
                    <span className={`text-[9px] font-medium text-center leading-tight ${
                      isComplete || isActive ? 'text-foreground' : 'text-muted-foreground'
                    }`}>{s.label}</span>
                    {i < steps.length - 1 && (
                      <div className="absolute" style={{ display: 'none' }} />
                    )}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Código de entrega */}
      {deliveryCode && active && !done && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl border-2 border-primary bg-primary/5 p-4 text-center"
        >
          <div className="flex items-center justify-center gap-2 mb-2">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <p className="text-sm font-semibold text-primary">Código de entrega</p>
          </div>
          <p className="font-mono text-5xl font-bold tracking-[0.4em] text-primary mb-2">
            {deliveryCode}
          </p>
          <p className="text-xs text-muted-foreground mb-3">
            Mostre este código ao entregador para confirmar o recebimento
          </p>
          <Button
            variant="outline"
            size="sm"
            className="text-xs"
            onClick={() => { navigator.clipboard.writeText(deliveryCode); toast.success('Código copiado!'); }}
          >
            <Copy className="mr-1.5 h-3.5 w-3.5" /> Copiar código
          </Button>
        </motion.div>
      )}

      {active && !done && order.courier_id && <CourierRouteTracking
        courierId={order.courier_id}
        status={order.status}
        shop={order.company?.latitude != null && order.company?.longitude != null
          ? { lat: Number(order.company.latitude), lng: Number(order.company.longitude) } : null}
        destination={order.delivery_latitude != null && order.delivery_longitude != null
          ? { lat: Number(order.delivery_latitude), lng: Number(order.delivery_longitude) } : null}
        destinationAddress={order.delivery_address}
      />}

      {/* Empresa */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center gap-3">
            <SafeImage src={order.company?.logo_url} alt={order.company?.name || 'Loja'} className="h-10 w-10 rounded-xl bg-muted object-contain p-0.5"
              fallback={<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10"><Store className="h-5 w-5 text-primary" /></div>} />
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-sm truncate">{order.company?.name}</p>
              {order.company?.address && (
                <p className="text-xs text-muted-foreground truncate flex items-center gap-1">
                  <MapPin className="h-3 w-3" />{order.company.address}
                </p>
              )}
            </div>
            {order.company?.phone && (
              <a href={`tel:${order.company.phone}`}>
                <Button variant="outline" size="icon" className="h-8 w-8 shrink-0">
                  <Phone className="h-4 w-4" />
                </Button>
              </a>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Itens */}
      <Card>
        <CardContent className="p-4 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Itens do pedido</p>
          {(order.items || []).map((item: any) => (
            <div key={item.id} className="flex justify-between text-sm">
              <span className="text-foreground">
                <span className="text-primary font-semibold">{item.quantity}×</span>{' '}{item.product?.name}
              </span>
              <span className="font-medium text-foreground">{formatPrice(item.price * item.quantity)}</span>
            </div>
          ))}
          <Separator className="my-2" />
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Taxa de entrega</span>
            <span>{formatPrice(order.delivery_fee || 0)}</span>
          </div>
          {paymentDetails && <div className="flex justify-between text-xs text-muted-foreground"><span>Tarifas do processamento (histórico)</span><span>{formatPrice(Math.max(0,paymentDetails.amount-Number(order.total_price||0)))}</span></div>}
          <div className="flex justify-between font-bold text-base">
            <span>Total {paymentDetails ? 'cobrado' : 'do pedido'}</span>
            <span className="text-primary">{formatPrice(paymentDetails?.amount ?? order.total_price ?? 0)}</span>
          </div>
        </CardContent>
      </Card>

      {/* Chat */}
      {!cancelled && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 px-1">
            Chat com loja e entregador
          </p>
          <OrderChat orderId={id!} className="h-72" />
        </div>
      )}

      {/* Entregador */}
      {order.courier_user && (
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10">
              <Truck className="h-4 w-4 text-primary" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold">{order.courier_user.name}</p>
              <p className="text-xs text-muted-foreground">Seu entregador</p>
            </div>
            {order.courier_user.phone && (
              <a href={`tel:${order.courier_user.phone}`}>
                <Button variant="outline" size="sm">
                  <Phone className="h-3.5 w-3.5 mr-1" /> Ligar
                </Button>
              </a>
            )}
          </CardContent>
        </Card>
      )}

      {/* Avaliação */}
      {done && (
        <Link to={`/review/${id}`}>
          <Button className="w-full btn-brand" size="lg">
            <Star className="mr-2 h-4 w-4" /> Avaliar pedido
          </Button>
        </Link>
      )}

      {/* Cancelar */}
      {!cancelled && !done && ['pending', 'paid', 'accepted_by_store'].includes(order.status) && (
        <Button
          variant="destructive"
          className="w-full"
          onClick={handleCancel}
          disabled={isCancelling}
        >
          {isCancelling ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Cancelar pedido
        </Button>
      )}
    </div>
  );
}
