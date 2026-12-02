import { SaleFinancialBreakdown } from '@/components/SaleFinancialBreakdown';
import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { 
  Package, Search, Filter, RefreshCw, ChevronRight,
  Clock, CheckCircle, XCircle, Truck, Store, User, MapPin,
  MoreVertical, Eye
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { ORDER_STATUS_LABELS, OrderStatus } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';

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

interface Order {
  id: string;
  status: string;
  total_price: number;
  delivery_fee: number;
  delivery_address: string;
  payment_method?: string;
  payment_status?: string;
  created_at: string;
  company?: { name: string };
  client?: { name: string; email?: string };
}

export default function AdminOrders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadOrders = async (showRefresh = false) => {
    if (showRefresh) setIsRefreshing(true);
    setIsLoading(true);
    
    try {
      let query = supabase
        .from('orders')
        .select(`
          id, status, total_price, delivery_fee, delivery_address,
          payment_method, payment_status, created_at, company_id, client_id,
          company:order_companies(name),
          client:users!orders_client_id_fkey(name, email)
        `)
        .order('created_at', { ascending: false })
        .limit(100);

      if (statusFilter !== 'all') {
        query = query.eq('status', statusFilter);
      }

      const { data, error } = await query;

      if (error) throw error;
      setOrders((data || []).map((row) => ({
        ...row,
        company: Array.isArray(row.company) ? row.company[0] : row.company,
        client: Array.isArray(row.client) ? row.client[0] : row.client,
      })) as Order[]);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Falha de autorização ao consultar pedidos';
      console.error('Erro ao carregar pedidos:', message);
      toast.error(message);
    } finally {
      setIsLoading(false);
      if (showRefresh) setIsRefreshing(false);
    }
  };

  useEffect(() => {
    loadOrders();
    
    const interval = setInterval(() => { if (!document.hidden) void loadOrders(true); }, 60000);
    return () => clearInterval(interval);
  }, [statusFilter]);

  const filteredOrders = orders.filter(order => {
    if (!searchQuery) return true;
    const query = searchQuery.toLowerCase();
    return (
      order.id.toLowerCase().includes(query) ||
      order.company?.name?.toLowerCase().includes(query) ||
      order.client?.name?.toLowerCase().includes(query) ||
      order.delivery_address?.toLowerCase().includes(query)
    );
  });

  const getStatusBadge = (status: string) => {
    const config: Record<string, { label: string; className: string }> = {
      pending: { label: 'Pendente', className: 'bg-warning/20 text-warning' },
      paid: { label: 'Pago', className: 'bg-blue-500/20 text-blue-500' },
      accepted_by_store: { label: 'Aceito', className: 'bg-blue-500/20 text-blue-500' },
      preparing: { label: 'Preparando', className: 'bg-primary/20 text-primary' },
      ready: { label: 'Pronto', className: 'bg-success/20 text-success' },
      waiting_courier: { label: 'Aguardando', className: 'bg-purple-500/20 text-purple-500' },
      on_delivery: { label: 'Em entrega', className: 'bg-primary/20 text-primary' },
      picked_up: { label: 'Retirado', className: 'bg-primary/20 text-primary' },
      delivered: { label: 'Entregue', className: 'bg-success/20 text-success' },
      cancelled: { label: 'Cancelado', className: 'bg-red-500/20 text-red-500' },
    };
    const c = config[status] || { label: status, className: 'bg-muted text-muted-foreground' };
    return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.className}`}>{c.label}</span>;
  };

  const getPaymentBadge = (status: string) => {
    const config: Record<string, { label: string; className: string }> = {
      pending: { label: 'Pendente', className: 'bg-warning/20 text-warning' },
      paid: { label: 'Pago', className: 'bg-success/20 text-success' },
      failed: { label: 'Falhou', className: 'bg-red-500/20 text-red-500' },
      refunded: { label: 'Estornado', className: 'bg-purple-500/20 text-purple-500' },
    };
    const c = config[status] || { label: status, className: 'bg-muted text-muted-foreground' };
    return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.className}`}>{c.label}</span>;
  };

  if (isLoading && orders.length === 0) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background py-4 pb-24 lg:pb-4 space-y-4">
      {/* Header */}
      <div className="container">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Pedidos</h1>
            <p className="text-sm text-foreground">Gerencie todos os pedidos da plataforma</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadOrders(true)}
            disabled={isRefreshing}
            className="border-border text-slate-200 hover:bg-secondary hover:text-foreground"
          >
            <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          </Button>
        </div>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row gap-3 mt-4">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Buscar por ID, loja, cliente ou endereço..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10 bg-card border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <div className="flex gap-2 flex-wrap">
            {['all', 'paid', 'preparing', 'ready', 'on_delivery', 'delivered', 'cancelled'].map((status) => (
              <Button
                key={status}
                variant={statusFilter === status ? 'default' : 'outline'}
                size="sm"
                onClick={() => setStatusFilter(status)}
                className={statusFilter === status ? 'bg-primary hover:bg-primary/90' : 'border-border text-slate-200 hover:bg-secondary'}
              >
                {status === 'all' ? 'Todos' : ORDER_STATUS_LABELS[status as OrderStatus] || status}
              </Button>
            ))}
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
          <Card className="bg-card border-border/50">
            <CardContent className="p-4">
              <p className="text-sm text-foreground">Total</p>
              <p className="text-2xl font-bold text-foreground">{orders.length}</p>
            </CardContent>
          </Card>
          <Card className="bg-card border-border/50">
            <CardContent className="p-4">
              <p className="text-sm text-foreground">Em andamento</p>
              <p className="text-2xl font-bold text-blue-400">
                {orders.filter(o => ['paid', 'accepted_by_store', 'preparing', 'ready', 'waiting_courier', 'on_delivery', 'picked_up'].includes(o.status)).length}
              </p>
            </CardContent>
          </Card>
          <Card className="bg-card border-border/50">
            <CardContent className="p-4">
              <p className="text-sm text-foreground">Entregues</p>
              <p className="text-2xl font-bold text-green-400">
                {orders.filter(o => o.status === 'delivered').length}
              </p>
            </CardContent>
          </Card>
          <Card className="bg-card border-border/50">
            <CardContent className="p-4">
              <p className="text-sm text-foreground">Cancelados</p>
              <p className="text-2xl font-bold text-red-400">
                {orders.filter(o => o.status === 'cancelled').length}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Orders List */}
      <div className="container">
        {filteredOrders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-card mb-4">
              <Package className="h-10 w-10 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-semibold text-foreground">Nenhum pedido encontrado</h3>
            <p className="text-sm text-muted-foreground mt-1">Tente ajustar os filtros de busca</p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredOrders.map((order, index) => (
              <motion.div
                key={order.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.02 }}
              >
                <Card className="overflow-hidden bg-card border-border/50 shadow-lg shadow-black/20">
                  <CardContent className="p-4">
                    <div className="flex items-start gap-4">
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-secondary">
                        <Package className="h-6 w-6 text-foreground" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-foreground">#{order.id.slice(0, 8)}</p>
                          {getStatusBadge(order.status)}
                          {order.payment_status && getPaymentBadge(order.payment_status)}
                        </div>
                        <div className="flex items-center gap-4 mt-1 text-sm text-foreground">
                          <span className="flex items-center gap-1">
                            <Store className="h-3 w-3" />
                            {order.company?.name || 'Loja'}
                          </span>
                          <span className="flex items-center gap-1">
                            <User className="h-3 w-3" />
                            {order.client?.name || 'Cliente'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 mt-1 text-sm text-muted-foreground">
                          <MapPin className="h-3 w-3" />
                          <span className="truncate">{order.delivery_address}</span>
                        </div>
                        <SaleFinancialBreakdown orderId={order.id} />
                        <div className="flex items-center justify-between mt-2">
                          <span className="text-sm text-muted-foreground">
                            {formatDate(order.created_at)}
                          </span>
                          <div className="flex items-center gap-3">
                            <span className="font-bold text-foreground">{formatPrice(order.total_price)}</span>
                            <Button variant="outline" size="sm" asChild className="border-border text-slate-200 hover:bg-secondary">
                              <Link to={`/admin/orders/${order.id}`}>
                                <Eye className="h-4 w-4 mr-1" />
                                Ver
                              </Link>
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
