import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Package, Clock, CheckCircle, XCircle, Truck, Store, 
  MapPin, Phone, ChevronRight, Search, Filter, RefreshCw,
  ShoppingBag, Star, MessageSquare, CalendarDays, CalendarPlus, KeyRound
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { ORDER_STATUS_LABELS, ORDER_STATUS_COLORS, OrderStatus, Order } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { SafeImage } from '@/components/SafeImage';

function formatPrice(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatDate(dateString: string) {
  const date = new Date(dateString);
  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function googleCalendarUrl(order: Order) {
  if (!order.scheduledStartAt || !order.scheduledEndAt) return '#';
  const compact = (value: string) => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `Atendimento - ${order.company?.name || 'Cidade Express'}`,
    dates: `${compact(order.scheduledStartAt)}/${compact(order.scheduledEndAt)}`,
    details: `Agendamento Cidade Express · Pedido ${order.id}`,
    location: order.company?.address || '',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

const statusFilters = [
  { value: 'all', label: 'Todos' },
  { value: 'pending,paid', label: 'Novos' },
  { value: 'accepted_by_store,preparing,ready', label: 'Em preparo' },
  { value: 'waiting_courier,on_delivery,picked_up', label: 'Em entrega' },
  { value: 'delivered', label: 'Entregues' },
  { value: 'cancelled', label: 'Cancelados' },
];

export default function OrdersPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState('all');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [ordersLoadError,setOrdersLoadError] = useState(false);
  const statusFingerprint=useRef('');
  const [pickupCodes, setPickupCodes] = useState<Record<string, string>>({});

  const loadOrders = async (showRefresh = false) => {
    if (!user?.id) return;
    if (showRefresh) setIsRefreshing(true);
    
    try {
      const { data, error } = await supabase
        .from('orders')
        .select(`
          id, client_id, company_id, courier_id, status, total_price, delivery_fee,
          delivery_address, delivery_city, delivery_state, payment_method,
          payment_status, notes, fulfillment_type, scheduled_start_at, scheduled_end_at, created_at, updated_at,
          company:order_companies(name, logo_url, phone, address, latitude, longitude),
          items:order_items(
            id,
            order_id,
            product_id,
            quantity,
            price,
            product:products(name, image)
          )
        `)
        .eq('client_id', user?.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      const mappedOrders = (data || []).map(row => {
        const company = Array.isArray(row.company) ? row.company[0] : row.company;
        return {
        id: row.id,
        clientId: row.client_id,
        companyId: row.company_id,
        courierId: row.courier_id,
        status: row.status,
        totalPrice: Number(row.total_price),
        deliveryFee: Number(row.delivery_fee),
        deliveryAddress: row.delivery_address,
        payment_status: row.payment_status,
        fulfillmentType: row.fulfillment_type,
        scheduledStartAt: row.scheduled_start_at,
        scheduledEndAt: row.scheduled_end_at,
        notes: row.notes,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        company: company ? { ...company, logoUrl: company.logo_url } : undefined,
        items: (row.items || []).map(item => ({
          id: item.id,
          orderId: item.order_id,
          productId: item.product_id,
          quantity: item.quantity,
          price: Number(item.price),
          product: Array.isArray(item.product) ? item.product[0] : item.product,
        })),
      } as Order;
      });
      setOrders(mappedOrders);
      statusFingerprint.current=JSON.stringify((data||[]).map(r=>[r.id,r.status,r.payment_status,r.updated_at]));
      setOrdersLoadError(false);
      const readyPickups = mappedOrders.filter(order => order.fulfillmentType === 'pickup' && order.status === 'ready');
      const codeEntries = await Promise.all(readyPickups.map(async order => {
        const { data: code } = await supabase.rpc('get_customer_pickup_code', { p_order_id: order.id });
        return [order.id, typeof code === 'string' ? code : ''] as const;
      }));
      setPickupCodes(Object.fromEntries(codeEntries.filter(([, code]) => code)));
    } catch (error) {
      console.error('Erro ao carregar pedidos:', error);
      setOrdersLoadError(true);
      toast.error('Erro ao carregar pedidos');
    } finally {
      setIsLoading(false);
      if (showRefresh) setIsRefreshing(false);
    }
  };

  useEffect(() => {
    if (!user?.id) return;
    loadOrders();

    const channel = supabase.channel(`client-orders-${user.id}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'orders', filter: `client_id=eq.${user.id}`,
      }, () => { void loadOrders(); })
      .subscribe();
    // Sonda leve de status a cada 10s; os joins completos só ocorrem quando algo muda.
    let polling=false;
    const poll=async()=>{
      if(document.hidden||polling)return;
      polling=true;
      try{
        const {data,error}=await supabase.from('orders').select('id,status,payment_status,updated_at')
          .eq('client_id',user.id).order('created_at',{ascending:false});
        if(error)throw error;
        const next=JSON.stringify((data||[]).map(r=>[r.id,r.status,r.payment_status,r.updated_at]));
        if(next!==statusFingerprint.current)await loadOrders();
        else setOrdersLoadError(false);
      }catch(e){setOrdersLoadError(true);console.warn('[orders-status] Sonda indisponível',e)}
      finally{polling=false;}
    };
    const interval = window.setInterval(() => { void poll(); }, 10000);
    const onFocus = () => { if (document.visibilityState === 'visible') void loadOrders(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      void supabase.removeChannel(channel);
    };
  }, [user?.id]);

  const filteredOrders = orders.filter(order => {
    // Filter by tab
    if (activeTab !== 'all') {
      const statuses = activeTab.split(',');
      if (!statuses.includes(order.status)) return false;
    }

    // Filter by search
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      const companyName = order.company?.name?.toLowerCase() || '';
      const orderId = order.id.toLowerCase();
      return companyName.includes(query) || orderId.includes(query);
    }

    return true;
  });

  const getStatusIcon = (status: OrderStatus) => {
    switch (status) {
      case 'pending':
      case 'paid':
        return <Clock className="h-4 w-4" />;
      case 'accepted_by_store':
      case 'preparing':
        return <Package className="h-4 w-4" />;
      case 'ready':
      case 'waiting_courier':
        return <ShoppingBag className="h-4 w-4" />;
      case 'on_delivery':
      case 'picked_up':
        return <Truck className="h-4 w-4" />;
      case 'delivered':
        return <CheckCircle className="h-4 w-4" />;
      case 'cancelled':
        return <XCircle className="h-4 w-4" />;
      default:
        return <Package className="h-4 w-4" />;
    }
  };

  const getStatusColor = (status: OrderStatus) => {
    const colors: Record<OrderStatus, string> = {
      pending: 'bg-yellow-500/20 text-yellow-500 border-yellow-500/30',
      paid: 'bg-blue-500/20 text-blue-500 border-blue-500/30',
      accepted_by_store: 'bg-blue-500/20 text-blue-500 border-blue-500/30',
      preparing: 'bg-primary/20 text-primary border-primary/30',
      ready: 'bg-green-500/20 text-green-500 border-green-500/30',
      waiting_courier: 'bg-purple-500/20 text-purple-500 border-purple-500/30',
      on_delivery: 'bg-primary/20 text-primary border-primary/30',
      picked_up: 'bg-primary/20 text-primary border-primary/30',
      delivered: 'bg-green-500/20 text-green-500 border-green-500/30',
      cancelled: 'bg-red-500/20 text-red-500 border-red-500/30',
    };
    return colors[status] || 'bg-slate-500/20 text-slate-500';
  };

  if (isLoading && orders.length === 0) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="container py-4 pb-24 lg:pb-4 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Meus Pedidos</h1>
          <p className="text-sm text-muted-foreground">
            Acompanhe o status dos seus pedidos
          </p>
        </div>
        <Button
          variant="outline"
          size="icon"
          onClick={() => loadOrders(true)}
          disabled={isRefreshing}
        >
          <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      {ordersLoadError&&<div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">Erro ao atualizar o status dos pedidos. Os dados na tela podem estar desatualizados; nova consulta automática em até 10 segundos.</div>}

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="text"
          placeholder="Buscar por loja ou pedido..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-10"
        />
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="w-full h-auto flex-wrap">
          {statusFilters.map((filter) => (
            <TabsTrigger 
              key={filter.value} 
              value={filter.value}
              className="flex-1 sm:flex-none"
            >
              {filter.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {/* Orders List */}
      {filteredOrders.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-muted mb-4">
            <Package className="h-10 w-10 text-muted-foreground" />
          </div>
          <h3 className="text-lg font-semibold">Nenhum pedido encontrado</h3>
          <p className="text-sm text-muted-foreground mt-1">
            {searchQuery || activeTab !== 'all' 
              ? 'Tente ajustar os filtros de busca'
              : 'Faça seu primeiro pedido!'
            }
          </p>
          {!searchQuery && activeTab === 'all' && (
            <Button className="mt-4" asChild>
              <Link to="/">Ver lojas</Link>
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <AnimatePresence>
            {filteredOrders.map((order, index) => (
              <motion.div
                key={order.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.05 }}
              >
                <Card className="overflow-hidden hover:shadow-md transition-shadow">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-3">
                        <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-muted">
                                                  <SafeImage src={order.company?.logoUrl} alt={order.company?.name || 'Loja'}
                                                    className="h-full w-full rounded-lg bg-muted object-contain p-0.5"
                                                    fallback={<Store className="h-6 w-6 text-muted-foreground" />} />
                                                </div>
                        <div>
                          <h3 className="font-semibold">{order.company?.name || 'Loja'}</h3>
                          <p className="text-xs text-muted-foreground">
                                                      {formatDate(order.createdAt || (order as any).created_at)}
                                                    </p>
                        </div>
                      </div>
                      <div className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${getStatusColor(order.status as OrderStatus)}`}>
                        {getStatusIcon(order.status as OrderStatus)}
                        {ORDER_STATUS_LABELS[order.status as OrderStatus] || order.status}
                      </div>
                    </div>
                  </CardHeader>
                  
                  <CardContent className="space-y-4">
                    {/* Items */}
                    <div className="space-y-2">
                      {order.items?.slice(0, 3).map((item: any) => (
                        <div key={item.id} className="flex items-center justify-between text-sm">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-muted-foreground">{item.quantity}x</span>
                            <span>{item.product?.name || 'Produto'}</span>
                          </div>
                          <span className="text-muted-foreground">
                            {formatPrice(item.price * item.quantity)}
                          </span>
                        </div>
                      ))}
                      {order.items?.length > 3 && (
                        <p className="text-xs text-muted-foreground">
                          +{order.items.length - 3} outros itens
                        </p>
                      )}
                    </div>

                    {order.fulfillmentType === 'service' && order.scheduledStartAt && (
                      <div className="flex flex-col gap-3 rounded-xl border border-primary/20 bg-primary/5 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-2">
                          <CalendarDays className="h-5 w-5 text-primary" />
                          <div>
                            <p className="text-xs text-muted-foreground">Atendimento agendado</p>
                            <p className="font-semibold">{formatDate(order.scheduledStartAt)}</p>
                          </div>
                        </div>
                        <Button variant="outline" size="sm" asChild>
                          <a href={googleCalendarUrl(order)} target="_blank" rel="noreferrer">
                            <CalendarPlus className="mr-2 h-4 w-4" />Adicionar ao Google Agenda
                          </a>
                        </Button>
                      </div>
                    )}

                    {order.fulfillmentType === 'pickup' && order.status === 'ready' && pickupCodes[order.id] && (
                      <div className="rounded-xl border-2 border-primary/30 bg-primary/5 p-4 text-center">
                        <p className="flex items-center justify-center gap-2 text-sm font-semibold"><KeyRound className="h-4 w-4" />Código para retirar na loja</p>
                        <p className="my-2 font-mono text-3xl font-black tracking-[0.35em] text-primary">{pickupCodes[order.id]}</p>
                        <p className="text-xs text-muted-foreground">Apresente este código somente no balcão. A retirada só é concluída depois da validação.</p>
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2 border-t">
                      <div>
                        <p className="text-xs text-muted-foreground">Total do pedido</p>
                        <p className="text-lg font-bold">{formatPrice(order.totalPrice || order.total || 0)}</p>
                        {order.fulfillmentType === 'delivery' && <p className="text-xs text-muted-foreground">Inclui {formatPrice(order.deliveryFee || 0)} de entrega</p>}
                        {order.fulfillmentType === 'pickup' && <p className="text-xs font-medium text-emerald-600">Retirada no local · sem taxa de entrega</p>}
                      </div>
                      <div className="flex gap-2">
                        {order.status === 'pending' && order.payment_status !== 'paid' && (
                          <Button size="sm" asChild>
                            <Link to={`/payment/${order.id}`}>
                              Pagar agora
                            </Link>
                          </Button>
                        )}
                        <Button variant="outline" size="sm" asChild>
                          <Link to={`/orders/${order.id}`}>
                            Ver detalhes
                            <ChevronRight className="ml-1 h-4 w-4" />
                          </Link>
                        </Button>
                        {order.status === 'delivered' && (
                          <Button
                            variant="outline"
                            size="sm"
                            asChild
                          >
                            <Link to={`/review/${order.id}`}>
                              <Star className="mr-1 h-4 w-4" />
                              Avaliar
                            </Link>
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
