import { StoreDeliveryButton } from '@/components/StoreDelivery';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader2, Clock, Package, Truck, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/utils';

interface OrderItem {
  id: string;
  product_id: string;
  quantity: number;
  price: number;
  product?: {
    name: string;
    price: number;
  };
}

interface Order {
  id: string;
  client_id: string;
  company_id: string;
  courier_id?: string;
  store_delivery?: boolean;
  customer_code_is_birth_date?: boolean;
  status: string;
  total_price: number;
  delivery_fee: number;
  delivery_address: string;
  created_at: string;
  updated_at?: string;
  items?: OrderItem[];
  client?: {
    name?: string;
    phone?: string;
    address?: string;
  };
  courier?: {
    name?: string;
  };
  company?: {
    name: string;
  };
}

type OrderStatus = 'pending' | 'preparing' | 'ready' | 'waiting_courier' | 'on_delivery' | 'delivered';

const STATUS_CONFIG: Record<OrderStatus, { label: string; color: string; icon: React.ReactNode }> = {
  pending: {
    label: 'Novos',
    color: 'bg-blue-500',
    icon: <Clock className="h-4 w-4" />
  },
  preparing: {
    label: 'Preparando',
    color: 'bg-warning',
    icon: <Package className="h-4 w-4" />
  },
  ready: {
    label: 'Pronto',
    color: 'bg-success',
    icon: <Package className="h-4 w-4" />
  },
  waiting_courier: {
    label: 'Aguardando Entregador',
    color: 'bg-primary',
    icon: <Truck className="h-4 w-4" />
  },
  on_delivery: {
    label: 'Em Entrega',
    color: 'bg-purple-500',
    icon: <Truck className="h-4 w-4" />
  },
  delivered: {
    label: 'Entregue',
    color: 'bg-green-600',
    icon: <Package className="h-4 w-4" />
  },
};

const POLLING_INTERVAL = 60_000; // Realtime é primário; polling é só contingência.

export default function OperationalPanel() {
  const { user } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isUpdating, setIsUpdating] = useState(false);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const fetchInFlight = useRef(false);

  const fetchOrders = useCallback(async () => {
    if (!companyId || fetchInFlight.current) return;
    fetchInFlight.current = true;

    try {
      const { data, error } = await supabase
              .from('orders')
              .select(`
                id, client_id, company_id, courier_id, store_delivery, customer_code_is_birth_date, status, total_price, delivery_fee,
                delivery_address, created_at, updated_at,
                items:order_items(id, product_id, quantity, price, product:products(name, price)),
                client:users!orders_client_id_fkey(name, phone, address)
              `)
              .eq('company_id', companyId)
              .in('status', ['pending', 'preparing', 'ready', 'waiting_courier', 'on_delivery', 'picked_up'])
              .order('created_at', { ascending: true });

      if (error) throw error;

      // Resolve todos os entregadores em duas consultas em lote. O código
      // anterior fazia uma consulta por pedido (N+1) a cada cinco segundos.
      const courierIds = [...new Set((data || []).map((order: any) => order.courier_id).filter(Boolean))] as string[];
      const { data: couriers } = courierIds.length
        ? await supabase.from('couriers').select('id,user_id').in('id', courierIds)
        : { data: [] as Array<{ id: string; user_id: string }> };
      const userIds = [...new Set((couriers || []).map(courier => courier.user_id).filter(Boolean))];
      const { data: courierUsers } = userIds.length
        ? await supabase.from('users').select('id,name,phone').in('id', userIds)
        : { data: [] as Array<{ id: string; name: string; phone: string }> };
      const courierUserId = new Map((couriers || []).map(courier => [courier.id, courier.user_id]));
      const usersById = new Map((courierUsers || []).map(courier => [courier.id, courier]));
      const ordersWithCourier = (data || []).map((order: any) => ({
        ...order,
        courier: order.courier_id ? usersById.get(courierUserId.get(order.courier_id) || '') : undefined,
      }));

      setOrders(ordersWithCourier);
    } catch (error) {
      console.error('Erro ao buscar pedidos:', error);
    } finally {
      setIsLoading(false);
      fetchInFlight.current = false;
    }
  }, [companyId]);

  const fetchCompany = useCallback(async () => {
    if (!user) return;

    const { data } = await supabase
      .from('companies')
      .select('id')
      .eq('owner_id', user.id)
      .limit(1)
      .maybeSingle();

    if (data) {
      setCompanyId(data.id);
    }
  }, [user]);

  useEffect(() => {
    fetchCompany();
  }, [fetchCompany]);

  useEffect(() => {
    if (companyId) {
      void fetchOrders();
      const channel = supabase.channel(`operational-orders-${companyId}`)
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'orders', filter: `company_id=eq.${companyId}`,
        }, () => { void fetchOrders(); })
        .subscribe();
      const refreshVisible = () => { if (!document.hidden) void fetchOrders(); };
      const interval = window.setInterval(refreshVisible, POLLING_INTERVAL);
      document.addEventListener('visibilitychange', refreshVisible);
      return () => {
        window.clearInterval(interval);
        document.removeEventListener('visibilitychange', refreshVisible);
        void supabase.removeChannel(channel);
      };
    }
  }, [companyId, fetchOrders]);

  const updateOrderStatus = async (orderId: string, newStatus: string) => {
      setIsUpdating(true);
      try {
        // Se o pedido ficar pronto, mudar para waiting_courier e distribuir
        if (newStatus === 'ready') {
          const { error } = await supabase
            .from('orders')
            .update({ status: 'waiting_courier', updated_at: new Date().toISOString() })
            .eq('id', orderId);
  
          if (error) throw error;
  
          // Chamar função de distribuição automática
          try {
            const { data: distResult, error: distError } = await supabase.functions.invoke('distribute-delivery', {
              body: { orderId },
            });
            
            if (distError) throw distError;
            
            console.log('Distribuição iniciada:', distResult);
            
            if (distResult?.nearbyCouriers > 0) {
              toast.success(`Pedido enviado para ${distResult.nearbyCouriers} entregador(es) próximo(s)`);
            } else {
              toast.warning('Nenhum entregador online próximo. O pedido ficará disponível até alguém aceitar.');
            }
          } catch (distError) {
            console.error('Erro ao distribuir entrega:', distError);
            toast.warning('Pedido pronto, mas houve erro ao notificar entregadores.');
          }
  
          toast.success('Pedido marcado como pronto e enviado para distribuição');
        } else {
          const { error } = await supabase
            .from('orders')
            .update({ status: newStatus, updated_at: new Date().toISOString() })
            .eq('id', orderId);
  
          if (error) throw error;
          toast.success(`Pedido atualizado para ${STATUS_CONFIG[newStatus as OrderStatus]?.label || newStatus}`);
        }
        
        fetchOrders();
      } catch (error: any) {
        toast.error(error.message || 'Erro ao atualizar pedido');
      } finally {
        setIsUpdating(false);
      }
    };

  const getOrdersByStatus = (status: OrderStatus) => {
    return orders.filter(order =>
      order.status === status || (status === 'on_delivery' && order.store_delivery && order.status === 'picked_up')
    );
  };

  const formatTime = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  };

  const formatPrice = (price: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(price);
  };

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!companyId) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <Package className="h-16 w-16 text-muted-foreground" />
        <h2 className="text-xl font-semibold">Nenhuma empresa encontrada</h2>
        <p className="text-muted-foreground">
          Você precisa ter uma empresa cadastrada para acessar o painel operacional.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Painel Operacional</h1>
          <p className="text-sm text-muted-foreground">
            Gerencie seus pedidos em tempo real
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <RefreshCw className="h-4 w-4" />
            Atualizando a cada 5s
          </div>
          <Button variant="outline" size="sm" onClick={fetchOrders} disabled={isUpdating}>
            <RefreshCw className={cn("h-4 w-4", isUpdating && "animate-spin")} />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {(Object.keys(STATUS_CONFIG) as OrderStatus[]).map((status) => {
          const config = STATUS_CONFIG[status];
          const statusOrders = getOrdersByStatus(status);
          
          return (
            <Card key={status} className="flex flex-col">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between text-sm font-medium">
                  <span className="flex items-center gap-2">
                    <span className={cn("flex h-6 w-6 items-center justify-center rounded-full text-foreground", config.color)}>
                      {config.icon}
                    </span>
                    {config.label}
                  </span>
                  <Badge variant="secondary">{statusOrders.length}</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex-1">
                <ScrollArea className="h-[calc(100vh-280px)]">
                  <div className="space-y-3">
                    {statusOrders.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        Nenhum pedido
                      </p>
                    ) : (
                      statusOrders.map((order) => (
                        <OrderCard
                          key={order.id}
                          order={order}
                          onUpdateStatus={updateOrderStatus}
                          isUpdating={isUpdating}
                          onStoreDeliveryUpdated={fetchOrders}
                          formatTime={formatTime}
                          formatPrice={formatPrice}
                        />
                      ))
                    )}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

interface OrderCardProps {
  order: Order;
  onStoreDeliveryUpdated: () => void;
  onUpdateStatus: (orderId: string, status: string) => void;
  isUpdating: boolean;
  formatTime: (date: string) => string;
  formatPrice: (price: number) => string;
}

function OrderCard({ order, onUpdateStatus, onStoreDeliveryUpdated, isUpdating, formatTime, formatPrice }: OrderCardProps) {
  return (
    <Card className="border-l-4 border-l-primary">
      <CardContent className="p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-mono text-xs text-muted-foreground">
            #{order.id.slice(0, 8)}
          </span>
          <span className="text-xs text-muted-foreground">
            {formatTime(order.created_at)}
          </span>
        </div>

        <div className="mb-2 text-sm font-medium">
          {order.client?.name || 'Cliente'}
        </div>

        <div className="mb-3 space-y-1">
          {(order.items || []).slice(0, 3).map((item) => (
            <div key={item.id} className="flex justify-between text-xs">
              <span>{item.quantity}x {item.product?.name || 'Produto'}</span>
              <span className="text-muted-foreground">{formatPrice(item.price * item.quantity)}</span>
            </div>
          ))}
          {(order.items || []).length > 3 && (
            <div className="text-xs text-muted-foreground">
              +{(order.items || []).length - 3} mais itens
            </div>
          )}
        </div>

        <div className="mb-3 flex items-center justify-between border-t pt-2">
          <span className="text-sm font-semibold">Total</span>
          <span className="text-sm font-bold">{formatPrice(order.total_price)}</span>
        </div>

        <div className="flex gap-2">
                  {order.status === 'pending' && (
                    <Button
                      size="sm"
                      className="flex-1"
                      onClick={() => onUpdateStatus(order.id, 'preparing')}
                      disabled={isUpdating}
                    >
                      <Package className="mr-1 h-3 w-3" />
                      Aceitar
                    </Button>
                  )}
                  {order.store_delivery && ['preparing', 'ready', 'picked_up'].includes(order.status) && (
                    <StoreDeliveryButton orderId={order.id} companyId={order.company_id}
                      action={order.status === 'picked_up' ? 'confirm' : 'start'}
                      codeLength={order.customer_code_is_birth_date ? 4 : 6}
                      disabled={isUpdating} onUpdated={onStoreDeliveryUpdated} />
                  )}
                  {!order.store_delivery && order.status === 'preparing' && (
                    <Button
                      size="sm"
                      className="flex-1"
                      onClick={() => onUpdateStatus(order.id, 'ready')}
                      disabled={isUpdating}
                    >
                      <Package className="mr-1 h-3 w-3" />
                      Pronto
                    </Button>
                  )}
                  {!order.store_delivery && order.status === 'ready' && (
                    <div className="flex-1 rounded-md bg-green-100 px-3 py-2 text-center text-xs font-medium text-green-700">
                      <Package className="mr-1 inline h-3 w-3" />
                      Pronto para distribuir
                    </div>
                  )}
                  {order.status === 'waiting_courier' && (
                    <div className="flex-1 rounded-md bg-primary/10 px-3 py-2 text-center text-xs font-medium text-primary">
                      <Truck className="mr-1 inline h-3 w-3" />
                      {order.courier?.name ? `Entregador: ${order.courier.name}` : 'Aguardando entregador...'}
                    </div>
                  )}
                  {order.status === 'on_delivery' && (
                    <div className="flex-1 rounded-md bg-purple-100 px-3 py-2 text-center text-xs font-medium text-purple-700">
                      <Truck className="mr-1 inline h-3 w-3" />
                      {order.courier?.name ? `Em entrega por ${order.courier.name}` : 'Em entrega'}
                    </div>
                  )}
                </div>
      </CardContent>
    </Card>
  );
}
