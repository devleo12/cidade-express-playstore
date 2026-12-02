"use client";

import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ShoppingBag, DollarSign, Clock, TrendingUp,
  Package, ChevronRight, RefreshCw, AlertCircle,
  Store, CheckCircle2, Truck, ArrowRight, Film, BadgePercent, Sparkles
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import ComzyraSyncOverview from '@/components/integrations/ComzyraSyncOverview';

function formatPrice(v: number | null | undefined) {
  return (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function formatDate(d: string) {
  return new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const STATUS_MAP: Record<string, { label: string; color: string }> = {
  paid:              { label: 'Novo',         color: 'bg-warning/15 text-warning' },
  accepted_by_store: { label: 'Aceito',       color: 'bg-info/15 text-info' },
  preparing:         { label: 'Preparando',   color: 'bg-primary/15 text-primary' },
  ready:             { label: 'Pronto',       color: 'bg-success/15 text-success' },
  waiting_courier:   { label: 'Aguardando',   color: 'bg-warning/15 text-warning' },
  on_delivery:       { label: 'Em entrega',   color: 'bg-primary/15 text-primary' },
  delivered:         { label: 'Entregue',     color: 'bg-success/15 text-success' },
  cancelled:         { label: 'Cancelado',    color: 'bg-destructive/15 text-destructive' },
};

function StatCard({ icon: Icon, label, value, sub }: { icon: any; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl bg-secondary p-4">
      <div className="flex items-center gap-2 mb-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10">
          <Icon className="h-4 w-4 text-primary" />
        </div>
        <span className="text-xs text-muted-foreground font-medium">{label}</span>
      </div>
      <p className="text-xl font-semibold text-foreground">{value}</p>
      {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
    </div>
  );
}

export default function BusinessDashboard() {
  const { user } = useAuth();
  const [company, setCompany] = useState<any>(null);
  const [stats, setStats] = useState({ today: 0, pending: 0, revenue: 0, preparing: 0 });
  const [recent, setRecent] = useState<any[]>([]);
  const [history,setHistory]=useState<{day:string;count:number;revenue:number}[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [hasInternalWallet, setHasInternalWallet] = useState(false);

  const load = async (showRefresh = false) => {
    if (!user) return;
    if (showRefresh) setRefreshing(true);
    try {
      const {data: co} = await supabase.from('companies').select('*').eq('owner_id', user.id).maybeSingle();
      setCompany(co);
      setHasInternalWallet(false);
      if (!co) return;
      const {data:ownerWallet}=await supabase.from('wallets').select('id').eq('user_id',user.id).maybeSingle();
      setHasInternalWallet(Boolean(ownerWallet?.id));

      const today = new Date(); today.setHours(0, 0, 0, 0);
      // Nunca usar select('*') em orders: códigos antifraude e campos de
      // liquidação têm acesso de leitura deliberadamente revogado no cliente.
      const { data: orders, error: ordersError } = await supabase
        .from('orders').select('id, status, total_price, created_at').eq('company_id', co.id)
        .order('created_at', { ascending: false }).limit(30);

      if (ordersError) throw ordersError;

      if (orders) {
        const todayOrders = orders.filter(o => new Date(o.created_at) >= today);
        setStats({
          today:     todayOrders.length,
          revenue:   todayOrders.filter(o => o.status === 'delivered').reduce((s, o) => s + Number(o.total_price), 0),
          pending:   orders.filter(o => o.status === 'paid').length,
          preparing: orders.filter(o => ['accepted_by_store', 'preparing'].includes(o.status)).length,
        });
        setRecent(orders.slice(0, 6));
        const days=Array.from({length:7},(_,i)=>{const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-(6-i));return {date:d,key:d.toISOString().slice(0,10),day:d.toLocaleDateString('pt-BR',{weekday:'short'}),count:0,revenue:0}});
        for(const o of orders){const d=new Date(o.created_at).toISOString().slice(0,10);const row=days.find(x=>x.key===d);if(row){row.count++;if(o.status==='delivered')row.revenue+=Number(o.total_price||0)}}
        setHistory(days.map(({day,count,revenue})=>({day,count,revenue})));
      }
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) void load(true); }, 60000);
    return () => clearInterval(t);
  }, [user]);

  if (isLoading) {
    return (
      <div className="container py-4 space-y-4">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-2 gap-3">
          {[1,2,3,4].map(i => <Skeleton key={i} className="h-24 rounded-xl" />)}
        </div>
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }

  if (!company) {
    return (
      <div className="container py-12 text-center space-y-4">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/10">
          <Store className="h-10 w-10 text-primary" />
        </div>
        <h2 className="text-xl font-semibold">Configure sua empresa</h2>
        <p className="text-muted-foreground text-sm max-w-xs mx-auto">
          Você ainda não tem uma empresa cadastrada. Complete o cadastro para começar a vender.
        </p>
        <Button asChild className="mt-2">
          <Link to="/business/settings">Cadastrar empresa</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="ce-business-dashboard container py-5 pb-24 lg:pb-8 space-y-6">

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-foreground">{company.name}</h1>
          <p className="text-sm text-muted-foreground capitalize">{company.category}</p>
        </div>
        <Button variant="ghost" size="icon" onClick={() => load(true)} disabled={refreshing} className="h-9 w-9">
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      <div className="ce-business-welcome"><div><span className="text-xs font-bold uppercase tracking-widest text-orange-600">Painel Cidade Express</span><h2 className="text-xl md:text-2xl font-extrabold text-[#121c3d] mt-1">Sua loja, em movimento.</h2><p className="text-sm text-slate-500">Pedidos, catálogo e presença digital no mesmo lugar.</p></div><Link to="/business/studio" className="ce-action-button"><Sparkles size={18}/> Criar story ou anúncio</Link></div>

      {!hasInternalWallet && (
        <div role="alert" className="flex items-start gap-3 rounded-xl border-2 border-amber-500 bg-amber-50 p-4 text-amber-950">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold">Ative sua carteira interna para acompanhar suas vendas</p>
            <p className="mt-1 text-sm">O pagamento fica na conta principal da AbacatePay. Os ganhos líquidos serão registrados na carteira interna após a conclusão validada do pedido.</p>
            <Button asChild size="sm" className="mt-3"><Link to="/wallet">Criar minha carteira</Link></Button>
          </div>
        </div>
      )}

      <ComzyraSyncOverview compact />

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3">
        <StatCard icon={ShoppingBag}  label="Pedidos hoje"   value={String(stats.today)}          sub="novos pedidos" />
        <StatCard icon={DollarSign}   label="Receita hoje"   value={formatPrice(stats.revenue)}    sub="pedidos entregues" />
        <StatCard icon={Clock}        label="Aguardando"     value={String(stats.pending)}         sub="precisam de ação" />
        <StatCard icon={Package}      label="Preparando"     value={String(stats.preparing)}       sub="em preparo" />
      </div>

      <section className="ce-dashboard-graph"><div className="flex justify-between items-center mb-5"><div><h2 className="font-bold text-lg">Desempenho da loja</h2><p className="text-xs text-muted-foreground">Últimos 7 dias · até 30 pedidos recentes</p></div><Link to="/business/ads" className="text-sm text-orange-600 font-bold flex gap-2"><BadgePercent size={17}/> Campanhas ADS</Link></div><div className="ce-chart-bars">{history.map((h,i)=><div className="ce-chart-column" key={i}><div className="ce-chart-fill" style={{height:`${Math.max(4,(h.count/Math.max(1,...history.map(v=>v.count)))*100)}%`}} title={`${h.count} pedidos · ${formatPrice(h.revenue)}`}/><small>{h.day.replace('.','')}</small></div>)}</div><div className="text-xs text-muted-foreground mt-3">Dados reais dos pedidos carregados; valores financeiros somente de pedidos entregues.</div></section>
      {/* Atalhos */}
      <div className="grid grid-cols-2 gap-2.5">
        {[
          { to: '/business/orders',   label: `Ver pedidos${stats.pending?' · '+stats.pending+' novos':''}`,   icon: Package },
          { to: '/business/products', label: 'Produtos',      icon: Store },
          { to: '/business/ads', label: 'Publicidade ADS', icon: BadgePercent },
          { to: '/business/studio', label: 'Stories e vídeos', icon: Film },
          { to: '/wallet',            label: 'Carteira',      icon: DollarSign },
          { to: '/business/settings', label: 'Configurações', icon: TrendingUp },
        ].map(item => (
          <Link key={item.to} to={item.to}
            className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm font-medium text-foreground hover:border-primary/30 hover:bg-primary/5 transition-colors group">
            <item.icon className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors" />
            {item.label}
            <ChevronRight className="ml-auto h-3.5 w-3.5 text-muted-foreground/50 group-hover:text-primary transition-colors" />
          </Link>
        ))}
      </div>

      {/* Alertas */}
      {stats.pending > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/8 px-4 py-3"
          style={{ background: 'hsl(var(--warning)/0.08)' }}
        >
          <AlertCircle className="h-5 w-5 text-warning shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-warning-foreground">
              {stats.pending} pedido{stats.pending > 1 ? 's' : ''} aguardando confirmação
            </p>
          </div>
          <Button asChild size="sm" className="shrink-0 h-7 text-xs">
            <Link to="/business/orders">Ver</Link>
          </Button>
        </motion.div>
      )}

      {/* Pedidos recentes */}
      {recent.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-foreground">Pedidos recentes</h2>
            <Link to="/business/orders" className="flex items-center gap-1 text-xs font-medium text-primary">
              Ver todos <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="space-y-2">
            {recent.map(order => {
              const s = STATUS_MAP[order.status] || { label: order.status, color: 'bg-muted text-muted-foreground' };
              return (
                <Link key={order.id} to={`/business/orders`}
                  className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 hover:border-primary/30 transition-colors group">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className="font-mono text-xs text-muted-foreground">#{order.id.slice(0,8)}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.color}`}>{s.label}</span>
                    </div>
                    <p className="text-sm font-medium text-foreground">{formatPrice(order.total_price)}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(order.created_at)}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground/40 group-hover:text-primary transition-colors shrink-0" />
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
