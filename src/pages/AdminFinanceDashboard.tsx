"use client";

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { 
  DollarSign, TrendingUp, Download, Calendar, Building, Truck,
  PieChart as PieChartIcon, ArrowUpRight, FileText, ShoppingBag,
  Users, CheckCircle2, XCircle, Clock, Loader2, Wallet
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { 
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, 
  ResponsiveContainer, Cell, PieChart, Pie
} from 'recharts';
import { supabase } from '@/integrations/supabase/client';
import { startOfDay, endOfDay, startOfWeek, endOfWeek, startOfMonth, endOfMonth, format } from 'date-fns';
import withdrawalService, { Withdrawal, STATUS_LABELS, STATUS_COLORS } from '@/services/withdrawalService';

interface FinanceStats {
  totalSales: number;
  platformCommission: number;
  companyPayout: number;
  courierPayout: number;
  orderCount: number;
  period: string;
}

interface PlatformFee {
  id: string;
  order_id: string;
  valor_plataforma: number;
  valor_empresa: number;
  valor_entregador: number;
  created_at: string;
  orders?: {
    company?: { name: string };
    client?: { name: string };
  };
}

function formatPrice(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function AdminFinanceDashboard() {
  const [period, setPeriod] = useState<'day' | 'week' | 'month' | 'custom'>('day');
  const [customFrom,setCustomFrom]=useState(format(new Date(),'yyyy-MM-dd'));
  const [customTo,setCustomTo]=useState(format(new Date(),'yyyy-MM-dd'));
  const [storeFilter,setStoreFilter]=useState('');
  const [storeOptions,setStoreOptions]=useState<Array<{id:string;name:string}>>([]);
  const [storeRows,setStoreRows]=useState<Array<Record<string,any>>>([]);
  const [filteredReport,setFilteredReport]=useState<Record<string,any>|null>(null);
  const [stats, setStats] = useState<FinanceStats | null>(null);
  const [centralSummaryError,setCentralSummaryError]=useState(false);
  const [platformFees, setPlatformFees] = useState<PlatformFee[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [mainTab, setMainTab] = useState<'dashboard' | 'withdrawals'>('dashboard');
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [withdrawalFilter, setWithdrawalFilter] = useState('pending');
  const [isLoadingWithdrawals, setIsLoadingWithdrawals] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);

  const loadWithdrawals = async () => {
    setIsLoadingWithdrawals(true);
    try {
      const list = await withdrawalService.getAllWithdrawals(
        withdrawalFilter === 'all' ? undefined : withdrawalFilter
      );
      setWithdrawals(list);
    } catch { toast.error('Erro ao carregar saques'); }
    finally { setIsLoadingWithdrawals(false); }
  };

  const handleProcess = async (w: Withdrawal) => {
    setProcessingId(w.id);
    try {
      if (w.status === 'pending') {
        await withdrawalService.approveWithdrawal(w.id);
        toast.success('Saque aprovado. Confira a confirmação Pix no histórico.');
      } else if(w.status==='approved') {
        const result=await withdrawalService.processWithdrawal(w.id);
        if(result.success) toast.success('Pix encaminhado, aguardando confirmação da AbacatePay.');
        else toast.error(result.error || 'Saque exige conciliação');
      } else {
        toast.error('Este saque não pode ser reenviado automaticamente. Concilie no provedor.');
      }
      loadWithdrawals();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao processar saque');
    } finally { setProcessingId(null); }
  };

  const handleReject = async (id: string) => {
    const reason = prompt('Motivo da rejeição:');
    if (!reason?.trim()) return;
    try {
      await withdrawalService.rejectWithdrawal(id, reason);
      toast.success('Saque rejeitado');
      loadWithdrawals();
    } catch (err: any) { toast.error(err.message); }
  };

  // Conciliação segura: usa a quote registrada quando o pagamento foi criado,
  // não recalcula comissão com uma regra percentual que pode ter mudado.
  useEffect(() => {
    let active=true;
    const refresh=async()=>{
      if (document.visibilityState==='hidden') return;
      const now=new Date();
      const from=period==='custom'?customFrom:format(period==='day'?startOfDay(now):period==='week'?startOfWeek(now,{weekStartsOn:1}):startOfMonth(now),'yyyy-MM-dd');
      const to=period==='custom'?customTo:format(period==='day'?endOfDay(now):period==='week'?endOfWeek(now,{weekStartsOn:1}):endOfMonth(now),'yyyy-MM-dd');
      if (!from || !to || from>to){setCentralSummaryError(true);setIsLoading(false);return;}
      const {data,error}=await (supabase as any).rpc('ce_admin_store_settlement_period',{p_from:from,p_to:to,p_company_id:storeFilter||null});
      if(!active)return;
      if(error){setCentralSummaryError(true);setIsLoading(false);return;}
      const rows=Array.isArray(data?.companies)?data.companies:[];
      setFilteredReport(data);setStoreRows(rows);setCentralSummaryError(false);
      const cents=(v:unknown)=>Number(v||0)/100;
      setStats({totalSales:cents(data?.customer_charged_cents),platformCommission:cents(data?.platform_commission_cents),
        companyPayout:cents(data?.store_due_cents),courierPayout:cents(data?.courier_due_cents),
        orderCount:Number(data?.paid_orders||0),period:`${from} a ${to}`});
      setIsLoading(false);
    };
    setIsLoading(true);
    void refresh();
    const id=window.setInterval(()=>void refresh(),60000);
    window.addEventListener('focus',refresh);
    return()=>{active=false;window.clearInterval(id);window.removeEventListener('focus',refresh);};
  },[period,customFrom,customTo,storeFilter]);

  useEffect(()=>{
    loadPlatformFees();
    void supabase.from('companies').select('id,name').order('name',{ascending:true}).limit(500)
      .then(({data,error})=>{if(!error&&data)setStoreOptions(data);});
  },[]);

  useEffect(() => {
    if (mainTab === 'withdrawals') loadWithdrawals();
  }, [mainTab]); // só recarrega ao trocar de aba, não a cada mudança de filtro

  const loadPlatformFees = async () => {
    try {
      const { data, error } = await supabase
        .from('platform_fees')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) throw error;
      setPlatformFees(data || []);
    } catch (error) {
      console.error('Erro ao carregar platform_fees:', error);
    }
  };

  const handleExport = () => {
    if (!filteredReport || centralSummaryError) return toast.error('Aguarde a conciliação do período antes de exportar.');
    const headers=['Loja','Pedidos pagos','Produtos brutos (R$)','Comissão da plataforma (R$)',
      'Líquido devido à loja (R$)','Crédito na carteira (R$)','Aguardando crédito (R$)','Saldo atual na carteira (R$)',
      'Saques concluídos no período da solicitação (R$)'];
    const csvSafe=(input:unknown)=>{
      const value=String(input??'');
      const sanitized=/^[=+@-]/.test(value)?`'${value}`:value;
      return `"${sanitized.replace(/"/g,'""')}"`;
    };
    const rows=storeRows.map(r=>[
      r.company_name,r.paid_orders,r.products_gross_cents,r.platform_commission_cents,
      r.store_due_cents,r.store_wallet_credited_cents,r.store_not_yet_credited_cents,r.current_wallet_available_cents,r.withdrawn_in_period_cents
    ].map((v,i)=>csvSafe(i<2?v:(Number(v||0)/100).toFixed(2).replace('.',','))).join(';'));
    const blob=new Blob(['\uFEFF',headers.map(csvSafe).join(';'),'\r\n',rows.join('\r\n')],{type:'text/csv;charset=utf-8;'});
    const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;
    link.download=`repasse-lojas-${filteredReport.from}-a-${filteredReport.to}.csv`;
    document.body.appendChild(link);link.click();link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    toast.success('Relatório financeiro exportado.');
  };

  if (isLoading && !stats) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  const chartData = stats ? [
    { name: 'Empresas', value: stats.companyPayout, color: '#1e3a5f' },
    { name: 'Entregadores', value: stats.courierPayout, color: '#f97316' },
    { name: 'Plataforma', value: stats.platformCommission, color: '#25b55e' },
  ] : [];

  return (
    <div className="min-h-screen bg-background py-4 space-y-6">
      <div className="container">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="font-display text-xl font-bold text-foreground">Financeiro</h1>
            <p className="text-sm text-muted-foreground">Dashboard, comissões e gestão de saques</p>
          </div>

          {/* Tab switcher */}
          <div className="flex items-center gap-2">
            <Tabs value={mainTab} onValueChange={(v: any) => setMainTab(v)}>
              <TabsList>
                <TabsTrigger value="dashboard">Dashboard</TabsTrigger>
                <TabsTrigger value="withdrawals" className="flex items-center gap-1.5">
                  <Wallet className="h-3.5 w-3.5" /> Saques
                  {withdrawals.filter(w => w.status === 'pending').length > 0 && mainTab !== 'withdrawals' && (
                    <span className="ml-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground">
                      {withdrawals.filter(w => w.status === 'pending').length}
                    </span>
                  )}
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {mainTab === 'dashboard' && (
          <div className="flex items-center gap-2">
            <Tabs value={period} onValueChange={(v: any) => setPeriod(v)} className="w-auto">
              <TabsList className="bg-card">
                <TabsTrigger value="day" className="text-foreground data-[state=active]:bg-primary data-[state=active]:text-foreground">Dia</TabsTrigger>
                <TabsTrigger value="week" className="text-foreground data-[state=active]:bg-primary data-[state=active]:text-foreground">Semana</TabsTrigger>
                <TabsTrigger value="month" className="text-foreground data-[state=active]:bg-primary data-[state=active]:text-foreground">Mês</TabsTrigger>
                <TabsTrigger value="custom">Personalizado</TabsTrigger>
              </TabsList>
            </Tabs>
            
            <Button variant="outline" size="sm" onClick={handleExport} className="gap-2">
              <Download className="h-4 w-4" />
              Exportar CSV
            </Button>
          </div>
            )}
          </div>
        </div>

        {mainTab==='dashboard'&&(
          <Card className="mt-5 border-primary/20">
            <CardHeader><CardTitle className="text-base">Conciliação de lojas · AbacatePay</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs space-y-1">Loja
                  <select className="block min-w-44 rounded-md border bg-background px-2 py-2" value={storeFilter} onChange={e=>setStoreFilter(e.target.value)}>
                    <option value="">Todas as lojas</option>
                    {(storeOptions.length?storeOptions:storeRows.map(r=>({id:r.company_id,name:r.company_name}))).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </label>
                {period==='custom'&&<>
                  <label className="text-xs space-y-1">Início<input type="date" className="block rounded-md border bg-background px-2 py-2" value={customFrom} onChange={e=>setCustomFrom(e.target.value)} /></label>
                  <label className="text-xs space-y-1">Fim<input type="date" className="block rounded-md border bg-background px-2 py-2" value={customTo} onChange={e=>setCustomTo(e.target.value)} /></label>
                </>}
                <Button variant="outline" size="sm" onClick={()=>{setStoreFilter('');setPeriod('day')}}>Limpar filtros</Button>
              </div>
              {centralSummaryError&&<p role="alert" className="text-sm text-amber-600">Falha na consulta financeira ou período inválido. Não use dados anteriores para aprovar saques.</p>}
              {filteredReport&&!centralSummaryError?<>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <div><p className="text-xs text-muted-foreground">Cobranças confirmadas</p><strong>{formatPrice(Number(filteredReport.customer_charged_cents||0)/100)}</strong></div>
                  <div><p className="text-xs text-muted-foreground">Líquido devido às lojas</p><strong>{formatPrice(Number(filteredReport.store_due_cents||0)/100)}</strong></div>
                  <div><p className="text-xs text-muted-foreground">Ainda não creditado às lojas</p><strong className="text-amber-600">{formatPrice(Number(filteredReport.store_not_yet_credited_cents||0)/100)}</strong></div>
                  <div><p className="text-xs text-muted-foreground">Comissão da plataforma</p><strong className="text-emerald-600">{formatPrice(Number(filteredReport.platform_commission_cents||0)/100)}</strong></div>
                </div>
                <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[840px] text-xs">
                  <thead className="bg-muted/50"><tr>{['Loja','Pedidos pagos','Produtos brutos','Comissão registrada','Líquido devido','Creditado carteira','Pendente crédito','Saldo atual na carteira','Saques concluídos no período'].map(h=><th key={h} className="p-2 text-left">{h}</th>)}</tr></thead>
                  <tbody>{storeRows.map(r=><tr key={r.company_id} className="border-t">
                    <td className="p-2 font-semibold">{r.company_name}</td><td className="p-2">{r.paid_orders}</td>
                    {[r.products_gross_cents,r.platform_commission_cents,r.store_due_cents,r.store_wallet_credited_cents,r.store_not_yet_credited_cents,r.current_wallet_available_cents,r.withdrawn_in_period_cents].map((v,i)=><td className="p-2" key={i}>{formatPrice(Number(v||0)/100)}</td>)}
                  </tr>)}{storeRows.length===0&&<tr><td className="p-4 text-muted-foreground" colSpan={9}>Nenhum pagamento centralizado confirmado no período.</td></tr>}</tbody>
                </table></div>
                <p className="text-[11px] text-muted-foreground">Filtro pela data de confirmação do pagamento no horário de Brasília. Valores apurados somente de pagamentos confirmados e respectivos valores registrados na cobrança, sem recriar percentual sobre vendas antigas. “Saques solicitados no período” usa a data da solicitação e não deve ser subtraído novamente de vendas anteriores. Taxa de pagamento e tarifa de saque são lançamentos distintos; o valor disponível real requer conciliação do provedor.</p>
              </>:<p className="text-sm text-muted-foreground">Carregando conciliação do período…</p>}
            </CardContent>
          </Card>
        )}
        {/* Aba de Saques */}
        {mainTab === 'withdrawals' && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <select
                value={withdrawalFilter}
                onChange={e => { setWithdrawalFilter(e.target.value); setTimeout(loadWithdrawals, 50); }}
                className="rounded-lg border bg-card px-3 py-2 text-sm text-foreground"
              >
                <option value="all">Todos</option>
                <option value="pending">Aguardando</option>
                <option value="processing">Em processo</option>
                <option value="completed">Concluídos</option>
                <option value="rejected">Rejeitados</option>
                <option value="failed">Falharam</option>
              </select>
              <Button variant="outline" size="sm" onClick={loadWithdrawals} disabled={isLoadingWithdrawals}>
                {isLoadingWithdrawals ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Atualizar'}
              </Button>
            </div>

            {isLoadingWithdrawals ? (
              <div className="flex justify-center py-12">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
              </div>
            ) : withdrawals.length === 0 ? (
              <Card>
                <CardContent className="py-12 text-center text-sm text-muted-foreground">
                  Nenhum saque encontrado
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-3">
                {withdrawals.map(w => (
                  <Card key={w.id} className="card-base">
                    <CardContent className="p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <p className="font-semibold text-foreground">{w.user?.name || 'Usuário'}</p>
                            <Badge className={STATUS_COLORS[w.status] + ' text-xs border'}>
                              {STATUS_LABELS[w.status]}
                            </Badge>
                          </div>
                          <p className="text-2xl font-bold text-primary">
                            R$ {Number(w.amount).toFixed(2)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Chave PIX: {w.pix_key_type?.toUpperCase()} — {w.pix_key}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Solicitado: {w.requested_at ? new Date(w.requested_at).toLocaleString('pt-BR') : '—'}
                          </p>
                          {w.failure_reason && (
                            <p className="text-xs text-destructive">Falha: {w.failure_reason}</p>
                          )}
                          {w.rejection_reason && (
                            <p className="text-xs text-destructive">Rejeitado: {w.rejection_reason}</p>
                          )}
                        </div>

                        {['pending', 'approved'].includes(w.status) && (
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              className="btn-brand"
                              onClick={() => handleProcess(w)}
                              disabled={processingId === w.id}
                            >
                              {processingId === w.id
                                ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                : <CheckCircle2 className="mr-2 h-4 w-4" />}
                              Aprovar e Pagar
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="border-destructive/30 text-destructive hover:bg-destructive/10"
                              onClick={() => handleReject(w.id)}
                              disabled={processingId === w.id}
                            >
                              <XCircle className="mr-2 h-4 w-4" /> Rejeitar
                            </Button>
                          </div>
                        )}

                        {false && w.status === 'failed' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleProcess(w)}
                            disabled={processingId === w.id}
                          >
                            {processingId === w.id
                              ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              : 'Tentar novamente'}
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {mainTab === 'dashboard' && stats && (
          <>
            {/* Cards de Resumo */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card className="border-l-4 border-l-primary bg-card border-border/50 shadow-lg shadow-black/20">
                <CardContent className="pt-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-foreground uppercase">Volume de Vendas</p>
                    <DollarSign className="h-4 w-4 text-primary" />
                  </div>
                  <p className="mt-1 text-2xl font-bold text-foreground">{formatPrice(stats.totalSales)}</p>
                  <div className="mt-2 flex items-center gap-1 text-[10px] text-muted-foreground">
                    <ArrowUpRight className="h-3 w-3 text-success" />
                    <span>{stats.orderCount} pedidos com pagamento confirmado</span>
                  </div>
                </CardContent>
              </Card>

            <Card className="border-l-4 border-l-success">
              <CardContent className="pt-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground uppercase">Comissão Plataforma</p>
                  <TrendingUp className="h-4 w-4 text-success" />
                </div>
                <p className="mt-1 text-2xl font-bold text-success">{formatPrice(stats.platformCommission)}</p>
                <p className="mt-2 text-[10px] text-muted-foreground">Comissão bruta contabilizada</p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-info">
              <CardContent className="pt-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground uppercase">Devido às Empresas</p>
                  <Building className="h-4 w-4 text-info" />
                </div>
                <p className="mt-1 text-2xl font-bold">{formatPrice(stats.companyPayout)}</p>
                <p className="mt-2 text-[10px] text-muted-foreground">Valor líquido dos produtos</p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-warning">
              <CardContent className="pt-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground uppercase">Pago Entregadores</p>
                  <Truck className="h-4 w-4 text-warning" />
                </div>
                <p className="mt-1 text-2xl font-bold">{formatPrice(stats.courierPayout)}</p>
                <p className="mt-2 text-[10px] text-muted-foreground">Total de taxas de entrega</p>
              </CardContent>
            </Card>
          </div>

          {/* Gráficos */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <FileText className="h-4 w-4 text-primary" />
                  Distribuição de Valores (R$)
                </CardTitle>
              </CardHeader>
              <CardContent className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" fontSize={12} />
                    <YAxis fontSize={12} tickFormatter={(v) => `R$ ${v}`} />
                    <Tooltip 
                      formatter={(v: number) => formatPrice(v)}
                      contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                    />
                    <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                      {chartData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <PieChartIcon className="h-4 w-4 text-primary" />
                  Participação (%)
                </CardTitle>
              </CardHeader>
              <CardContent className="h-[300px] flex flex-col items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={chartData}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={80}
                      paddingAngle={5}
                      dataKey="value"
                    >
                      {chartData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v: number) => formatPrice(v)} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="mt-4 space-y-2 w-full">
                  {chartData.map((item) => (
                    <div key={item.name} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
                        <span className="text-muted-foreground">{item.name}</span>
                      </div>
                      <span className="font-semibold">
                        {stats.totalSales > 0 ? ((item.value / stats.totalSales) * 100).toFixed(1) : '0'}%
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Tabela de Comissões Recentes */}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-primary" />
                Comissões por Pedido
              </CardTitle>
            </CardHeader>
            <CardContent>
              {platformFees.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="pb-2 font-medium">Pedido</th>
                        <th className="pb-2 font-medium">Data</th>
                        <th className="pb-2 font-medium text-right">Plataforma</th>
                        <th className="pb-2 font-medium text-right">Empresa</th>
                        <th className="pb-2 font-medium text-right">Entregador</th>
                        <th className="pb-2 font-medium text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {platformFees.slice(0, 10).map((fee) => (
                        <tr key={fee.id} className="border-b">
                          <td className="py-2 font-mono text-xs">#{fee.order_id.slice(0, 8)}</td>
                          <td className="py-2 text-xs text-muted-foreground">
                            {new Date(fee.created_at).toLocaleDateString('pt-BR')}
                          </td>
                          <td className="py-2 text-right text-success">{formatPrice(fee.valor_plataforma)}</td>
                          <td className="py-2 text-right">{formatPrice(fee.valor_empresa)}</td>
                          <td className="py-2 text-right">{formatPrice(fee.valor_entregador)}</td>
                          <td className="py-2 text-right font-medium">
                            {formatPrice(fee.valor_plataforma + fee.valor_empresa + fee.valor_entregador)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Nenhuma comissão registrada ainda
                </p>
              )}
            </CardContent>
          </Card>
        </>
      )}
      </div>
    </div>
  );
}
