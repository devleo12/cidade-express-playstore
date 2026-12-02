import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  Users, Store, Truck, Package, DollarSign, TrendingUp,
  AlertCircle, RefreshCw, ArrowRight, Settings, Shield
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/integrations/supabase/client';
import { Link } from 'react-router-dom';

interface DashboardStats {
  users:   { total: number; clients: number; companies: number; couriers: number };
  orders:  { today: number; pending: number; inProgress: number; delivered: number; cancelled: number; yesterday: number };
  revenue: { today: number; yesterday: number; week: number; month: number; platformFees: number };
  pendingApprovals: { companies: number; couriers: number };
}

function fmt(v: number) { return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
function pct(a: number, b: number) {
  if (!b) return null;
  const d = ((a - b) / b * 100).toFixed(0);
  return { val: d, up: Number(d) >= 0 };
}

function Metric({ label, value, sub, accent }: { label: string; value: string | number; sub?: string; accent?: boolean }) {
  return (
    <div className="rounded-xl bg-secondary p-4">
      <p className="text-xs text-muted-foreground font-medium mb-1.5">{label}</p>
      <p className={`text-2xl font-semibold ${accent ? 'text-primary' : 'text-foreground'}`}>{value}</p>
      {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
    </div>
  );
}

function InfoRow({ label, value, dot }: { label: string; value: number; dot?: string }) {
  return (
    <div className="flex items-center justify-between py-2 border-b last:border-0">
      <div className="flex items-center gap-2">
        {dot && <span className="h-2 w-2 rounded-full" style={{ background: dot }} />}
        <span className="text-sm text-muted-foreground">{label}</span>
      </div>
      <span className="text-sm font-semibold text-foreground">{value}</span>
    </div>
  );
}

export default function AdminDashboard() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const load = async () => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_admin_dashboard_stats');
      if (error) throw error;
      setStats(data as DashboardStats);
    } finally { setIsLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const ordersChange = stats ? pct(stats.orders.today, stats.orders.yesterday) : null;
  const revenueChange = stats ? pct(stats.revenue.today, stats.revenue.yesterday) : null;
  const pendingCount = (stats?.pendingApprovals.companies||0) + (stats?.pendingApprovals.couriers||0);

  if (isLoading) {
    return (
      <div className="container py-4 space-y-4">
        <Skeleton className="h-8 w-40" />
        <div className="grid grid-cols-2 gap-3">
          {[1,2,3,4].map(i => <Skeleton key={i} className="h-24 rounded-xl" />)}
        </div>
        <Skeleton className="h-48 rounded-xl" />
      </div>
    );
  }

  return (
    <div className="container py-4 pb-24 lg:pb-6 space-y-5">

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Dashboard</h1>
          <p className="text-sm text-muted-foreground">Visão geral da plataforma</p>
        </div>
        <Button variant="ghost" size="icon" onClick={load} className="h-9 w-9">
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {/* Alerta aprovações */}
      {pendingCount > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}
          className="flex items-start gap-3 rounded-xl border border-warning/40 px-4 py-3"
          style={{ background: 'hsl(var(--warning)/0.08)' }}
        >
          <AlertCircle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium">
              {pendingCount} aprovação{pendingCount > 1 ? 'ções' : ''} pendente{pendingCount > 1 ? 's' : ''}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {stats?.pendingApprovals.companies ? `${stats.pendingApprovals.companies} empresa(s)` : ''}
              {stats?.pendingApprovals.companies && stats?.pendingApprovals.couriers ? ' · ' : ''}
              {stats?.pendingApprovals.couriers ? `${stats.pendingApprovals.couriers} entregador(es)` : ''}
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            {!!stats?.pendingApprovals.companies && (
              <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                <Link to="/admin/companies">Empresas</Link>
              </Button>
            )}
            {!!stats?.pendingApprovals.couriers && (
              <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                <Link to="/admin/couriers">Entregadores</Link>
              </Button>
            )}
          </div>
        </motion.div>
      )}

      {/* KPIs principais */}
      <div className="grid grid-cols-2 gap-3">
        <Metric label="Pedidos hoje"      value={stats?.orders.today||0}
          sub={ordersChange ? `${ordersChange.up?'+':''}${ordersChange.val}% vs ontem` : undefined} />
        <Metric label="Receita hoje"      value={fmt(stats?.revenue.today||0)} accent
          sub={revenueChange ? `${revenueChange.up?'+':''}${revenueChange.val}% vs ontem` : undefined} />
        <Metric label="Comissão plataforma" value={fmt(stats?.revenue.platformFees||0)}
          sub="estimado (10%)" />
        <Metric label="Total de usuários"  value={stats?.users.total||0} />
      </div>

      {/* Grid de detalhe */}
      <div className="grid gap-3 md:grid-cols-3">
        {/* Usuários */}
        <div className="rounded-xl border bg-card px-4 py-4">
          <div className="flex items-center gap-2 mb-3">
            <Users className="h-4 w-4 text-primary" />
            <p className="text-sm font-semibold">Usuários por tipo</p>
          </div>
          <InfoRow label="Clientes"    value={stats?.users.clients||0} />
          <InfoRow label="Empresas"    value={stats?.users.companies||0} />
          <InfoRow label="Entregadores" value={stats?.users.couriers||0} />
        </div>

        {/* Status pedidos */}
        <div className="rounded-xl border bg-card px-4 py-4">
          <div className="flex items-center gap-2 mb-3">
            <Package className="h-4 w-4 text-primary" />
            <p className="text-sm font-semibold">Status dos pedidos</p>
          </div>
          <InfoRow label="Pendentes"    value={stats?.orders.pending||0}    dot="#f59e0b" />
          <InfoRow label="Em andamento" value={stats?.orders.inProgress||0} dot="hsl(var(--primary))" />
          <InfoRow label="Entregues"    value={stats?.orders.delivered||0}  dot="#22c55e" />
          <InfoRow label="Cancelados"   value={stats?.orders.cancelled||0}  dot="#ef4444" />
        </div>

        {/* Receita por período */}
        <div className="rounded-xl border bg-card px-4 py-4">
          <div className="flex items-center gap-2 mb-3">
            <DollarSign className="h-4 w-4 text-primary" />
            <p className="text-sm font-semibold">Receita por período</p>
          </div>
          <InfoRow label="Hoje"       value={stats?.revenue.today||0}  />
          <InfoRow label="Semana"     value={stats?.revenue.week||0}   />
          <InfoRow label="Mês"        value={stats?.revenue.month||0}  />
        </div>
      </div>

      {/* Ações rápidas */}
      <div>
        <h2 className="text-sm font-semibold mb-2.5">Ações rápidas</h2>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {[
            { to: '/admin/orders',    icon: Package,  label: 'Pedidos',      sub: 'Todos os pedidos' },
            { to: '/admin/companies', icon: Store,    label: 'Empresas',     sub: 'Gerenciar lojas' },
            { to: '/admin/couriers',  icon: Truck,    label: 'Entregadores', sub: 'Gerenciar motoristas' },
            { to: '/admin/finance',   icon: DollarSign, label: 'Financeiro', sub: 'Saques e comissões' },
          ].map(item => (
            <Link key={item.to} to={item.to}
              className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 hover:border-primary/30 hover:bg-primary/5 transition-colors group">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 shrink-0">
                <item.icon className="h-4 w-4 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{item.label}</p>
                <p className="text-xs text-muted-foreground truncate">{item.sub}</p>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
