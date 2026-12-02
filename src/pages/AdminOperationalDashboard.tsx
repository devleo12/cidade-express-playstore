"use client";

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Activity,
  Package,
  Truck,
  Store,
  Users,
  Clock,
  Circle
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { COURIER_AVAILABILITY_LABELS, type CourierAvailabilityStatus } from '@/lib/courier-status';

interface OperationalData {
  activeOrders: any[];
  ongoingDeliveries: any[];
  onlineCouriers: any[];
  openCompanies: any[];
  counts: {
    orders: number;
    deliveries: number;
    couriers: number;
    companies: number;
  };
}

interface CityLiquidity { city_id:string;city_name:string;operation_active:boolean;active_stores:number;open_stores:number;categories:number;approved_couriers:number;available_couriers:number;orders_last_hour:number;avg_acceptance_minutes:number|null;avg_eta_minutes:number|null;cancellation_rate:number|null;late_deliveries:number;completion_rate:number|null;missing_metrics:string[] }

export default function AdminOperationalDashboard() {
  const [data, setData] = useState<OperationalData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [cityLiquidity, setCityLiquidity] = useState<CityLiquidity[]>([]);

  useEffect(() => {
    loadInitialData();
    
    // Realtime cobre mudancas frequentes; este ciclo e apenas fallback e pausa em segundo plano.
    const interval = setInterval(() => { if (!document.hidden) loadInitialData(); }, 60000);
    return () => clearInterval(interval);
  }, []);

  const loadInitialData = async () => {
    setIsLoading(true);
    try {
      // 1. Pedidos Ativos (não entregues e não cancelados)
      const { data: activeOrders } = await supabase
        .from('orders')
        .select('id, status, total_price, created_at, company:order_companies(name)')
        .not('status', 'in', '("delivered","cancelled")')
        .order('created_at', { ascending: false });

      // 2. Entregas em andamento
      const { data: ongoingDeliveries } = await supabase
        .from('deliveries')
        .select('id, status, order_id, courier_id')
        .eq('status', 'assigned');

      // 3. Entregadores Online
      const { data: onlineCouriers } = await supabase
        .from('couriers')
        .select('id, approval_status, availability_status, user:users(name)')
        .eq('approval_status', 'aprovado')
        .eq('availability_status', 'online');

      // 4. Empresas Abertas
      const { data: openCompanies } = await supabase
        .from('companies')
        .select('id, name, category')
        .eq('is_open', true);

      const { data: liquidity } = await supabase.functions.invoke('city-liquidity', { body: {} });
      setCityLiquidity((liquidity?.cities || []) as CityLiquidity[]);

      setData({
        activeOrders: activeOrders || [],
        ongoingDeliveries: ongoingDeliveries || [],
        onlineCouriers: onlineCouriers || [],
        openCompanies: openCompanies || [],
        counts: {
          orders: activeOrders?.length || 0,
          deliveries: ongoingDeliveries?.length || 0,
          couriers: onlineCouriers?.length || 0,
          companies: openCompanies?.length || 0
        }
      });
    } catch (error) {
      console.error('Erro ao carregar dados operacionais:', error);
      toast.error('Erro ao carregar dados do banco');
    } finally {
      setIsLoading(false);
    }
  };

  if (isLoading || !data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background py-4 space-y-6">
      <div className="container">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/20">
              <Activity className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-foreground">Monitoramento Operacional</h1>
              <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold tracking-wider">
                <Circle className="h-2 w-2 fill-current text-success animate-pulse" />
                <span className="text-success">
                  Atualização automática
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 mt-4">
          <Card className="border-l-4 border-l-primary bg-card border-border/50 shadow-lg shadow-black/20">
            <CardContent className="pt-4">
              <div className="flex items-center justify-between">
                <Package className="h-5 w-5 text-primary" />
                <span className="text-2xl font-bold text-foreground">{data.counts.orders}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Pedidos Ativos</p>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-warning bg-card border-border/50 shadow-lg shadow-black/20">
            <CardContent className="pt-4">
              <div className="flex items-center justify-between">
                <Truck className="h-5 w-5 text-warning" />
                <span className="text-2xl font-bold text-foreground">{data.counts.deliveries}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Em Entrega</p>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-success bg-card border-border/50 shadow-lg shadow-black/20">
            <CardContent className="pt-4">
              <div className="flex items-center justify-between">
                <Users className="h-5 w-5 text-success" />
                <span className="text-2xl font-bold text-foreground">{data.counts.couriers}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Entregadores Online</p>
            </CardContent>
          </Card>

        <Card className="border-l-4 border-l-info">
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <Store className="h-5 w-5 text-info" />
              <span className="text-2xl font-bold">{data.counts.companies}</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Lojas Abertas</p>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader><CardTitle className="text-sm">Liquidez operacional por cidade</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="border-b text-left"><th className="p-2">Cidade</th><th>Lojas abertas</th><th>Categorias</th><th>Entregadores</th><th>Pedidos/h</th><th>Aceite</th><th>ETA</th><th>Cancel.</th><th>Conclusao</th><th>Leitura</th></tr></thead>
            <tbody>{cityLiquidity.map(city=><tr key={city.city_id} className="border-b"><td className="p-2 font-medium">{city.city_name}</td><td>{city.open_stores}/{city.active_stores}</td><td>{city.categories}</td><td>{city.available_couriers}/{city.approved_couriers}</td><td>{city.orders_last_hour}</td><td>{city.avg_acceptance_minutes==null?'Sem dados':`${city.avg_acceptance_minutes} min`}</td><td>{city.avg_eta_minutes==null?'Sem dados':`${city.avg_eta_minutes} min`}</td><td>{city.cancellation_rate==null?'Sem amostra':`${city.cancellation_rate}%`}</td><td>{city.completion_rate==null?'Sem amostra':`${city.completion_rate}%`}</td><td><Badge variant={city.operation_active&&city.open_stores>0&&city.available_couriers>0?'default':'secondary'}>{city.operation_active&&city.open_stores>0&&city.available_couriers>0?'Operavel':'Atencao'}</Badge>{city.missing_metrics?.length>0&&<p className="mt-1 text-muted-foreground">Ausente: {city.missing_metrics.join(', ')}</p>}</td></tr>)}</tbody>
          </table>
          {cityLiquidity.length===0&&<p className="py-4 text-muted-foreground">Nenhuma cidade configurada.</p>}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="flex flex-col h-[500px]">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" />
              Fluxo de Pedidos Recentes
            </CardTitle>
          </CardHeader>
          <CardContent className="flex-1 p-0">
            <ScrollArea className="h-full">
              <div className="p-4 space-y-3">
                <AnimatePresence initial={false}>
                  {data.activeOrders.map((order) => (
                    <motion.div
                      key={order.id}
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 20 }}
                      className="p-3 rounded-lg border bg-card hover:bg-secondary/50 transition-colors"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="text-xs font-bold text-foreground">#{order.id.slice(0, 8)}</p>
                          <p className="text-sm font-medium text-muted-foreground">{order.company?.name}</p>
                        </div>
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {order.status.replace(/_/g, ' ')}
                        </Badge>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {new Date(order.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        <span className="font-bold text-primary">
                          {order.total_price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                        </span>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
                {data.activeOrders.length === 0 && (
                  <div className="py-12 text-center text-muted-foreground">
                    <Package className="h-8 w-8 mx-auto mb-2 opacity-20" />
                    <p className="text-xs">Nenhum pedido ativo no momento</p>
                  </div>
                )}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card className="h-[240px]">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Truck className="h-4 w-4 text-success" />
                Entregadores Online
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ScrollArea className="h-[180px]">
                <div className="p-4 grid grid-cols-1 gap-2">
                  {data.onlineCouriers.map((courier) => (
                    <div key={courier.id} className="flex items-center justify-between p-2 rounded-lg bg-secondary/30 border border-transparent hover:border-success/20">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-2 rounded-full bg-success" />
                        <span className="text-xs font-medium">{courier.user?.name}</span>
                      </div>
                      <Badge variant="secondary" className="text-[9px] uppercase">
                        {COURIER_AVAILABILITY_LABELS[courier.availability_status as CourierAvailabilityStatus] ?? courier.availability_status}
                      </Badge>
                    </div>
                  ))}
                  {data.onlineCouriers.length === 0 && (
                    <p className="text-center py-8 text-xs text-muted-foreground">Nenhum entregador online</p>
                  )}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card className="h-[240px]">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Store className="h-4 w-4 text-info" />
                Lojas Abertas
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ScrollArea className="h-[180px]">
                <div className="p-4 grid grid-cols-1 gap-2">
                  {data.openCompanies.map((company) => (
                    <div key={company.id} className="flex items-center justify-between p-2 rounded-lg bg-secondary/30">
                      <span className="text-xs font-medium">{company.name}</span>
                      <span className="text-[10px] text-muted-foreground capitalize">{company.category}</span>
                    </div>
                  ))}
                  {data.openCompanies.length === 0 && (
                    <p className="text-center py-8 text-xs text-muted-foreground">Nenhuma loja aberta</p>
                  )}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </div>
        </div>
      </div>
    </div>
  );
}
