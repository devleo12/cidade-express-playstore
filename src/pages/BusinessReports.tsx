import { useEffect, useMemo, useState } from 'react';
import { BarChart3, CalendarRange, Download, Loader2, RefreshCw, ReceiptText } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';

type ReportRow = {
  order_id: string; created_at: string; status: string; payment_status: string; payment_method: string | null;
  gross_total: number; products_total: number; delivery_fee: number; platform_fee: number;
  provider_fee: number; discounts: number; refunds: number; store_net: number;
};

const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dateInput = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const endExclusive = (value: string) => { const d = new Date(`${value}T00:00:00`); d.setDate(d.getDate() + 1); return d.toISOString(); };
const methodLabel: Record<string, string> = { pix: 'PIX', card: 'Cartão', credit_card: 'Cartão', cash_on_delivery: 'Dinheiro na entrega', card_on_delivery: 'Maquininha na entrega' };

export default function BusinessReports() {
  const [from, setFrom] = useState(dateInput(startOfToday()));
  const [to, setTo] = useState(dateInput(startOfToday()));
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);

  const setPreset = (kind: 'today' | 'week' | 'month') => {
    const end = startOfToday();
    const begin = new Date(end);
    if (kind === 'week') begin.setDate(begin.getDate() - 6);
    if (kind === 'month') begin.setDate(1);
    setFrom(dateInput(begin)); setTo(dateInput(end));
  };

  const load = async () => {
    if (!from || !to || from > to) { toast.error('Escolha um período válido.'); return; }
    setLoading(true);
    try {
      const { data, error } = await (supabase as any).rpc('ce_company_sales_report', {
        p_from: new Date(`${from}T00:00:00`).toISOString(), p_to: endExclusive(to),
      });
      if (error) throw error;
      setRows((data || []).map((row: ReportRow) => ({ ...row,
        gross_total: Number(row.gross_total || 0), products_total: Number(row.products_total || 0),
        delivery_fee: Number(row.delivery_fee || 0), platform_fee: Number(row.platform_fee || 0),
        provider_fee: Number(row.provider_fee || 0), discounts: Number(row.discounts || 0),
        refunds: Number(row.refunds || 0), store_net: Number(row.store_net || 0),
      })));
    } catch (error) {
      console.error(error); toast.error('Não foi possível carregar o relatório financeiro.');
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, [from, to]);

  const totals = useMemo(() => rows.reduce((acc, row) => ({
    gross: acc.gross + row.gross_total, net: acc.net + row.store_net,
    fees: acc.fees + row.platform_fee + row.provider_fee, delivery: acc.delivery + row.delivery_fee,
    refunds: acc.refunds + row.refunds, products: acc.products + row.products_total,
  }), { gross: 0, net: 0, fees: 0, delivery: 0, refunds: 0, products: 0 }), [rows]);

  const daily = useMemo(() => {
    const map = new Map<string, { label: string; value: number; count: number }>();
    for (const row of rows) {
      const date = new Date(row.created_at);
      const key = date.toLocaleDateString('en-CA');
      const current = map.get(key) || { label: date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }), value: 0, count: 0 };
      current.value += row.store_net; current.count += 1; map.set(key, current);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
  }, [rows]);
  const maxDaily = Math.max(1, ...daily.map(day => day.value));

  const exportCsv = () => {
    const header = ['Pedido','Data','Status','Pagamento','Bruto','Produtos','Entrega','Taxa plataforma','Taxa gateway','Descontos','Estornos','Líquido loja'];
    const body = rows.map(row => [row.order_id, new Date(row.created_at).toLocaleString('pt-BR'), row.status,
      methodLabel[row.payment_method || ''] || row.payment_method || '', row.gross_total, row.products_total, row.delivery_fee,
      row.platform_fee, row.provider_fee, row.discounts, row.refunds, row.store_net]);
    const csv = [header, ...body].map(line => line.map(value => `"${String(value).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
    link.download = `cidade-express-vendas-${from}-a-${to}.csv`; link.click(); URL.revokeObjectURL(link.href);
  };

  const cards = [
    ['Faturamento cobrado', totals.gross, 'Total efetivamente cobrado'],
    ['Vendas de produtos', totals.products, 'Sem a taxa de entrega'],
    ['Taxas', totals.fees, 'Plataforma + processamento'],
    ['Líquido da loja', totals.net, 'Após taxas e estornos'],
  ] as const;

  return <div className="container space-y-5 py-5 pb-24 lg:pb-8">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="flex items-center gap-2 text-2xl font-bold"><BarChart3 className="h-6 w-6 text-primary" /> Relatórios de vendas</h1>
        <p className="text-sm text-muted-foreground">Valores pagos, taxas, entregas, estornos e líquido da loja.</p></div>
      <Button variant="outline" onClick={exportCsv} disabled={!rows.length}><Download className="mr-2 h-4 w-4" />Exportar CSV</Button>
    </div>

    <Card><CardContent className="flex flex-wrap items-end gap-3 p-4">
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={() => setPreset('today')}>Hoje</Button><Button size="sm" variant="secondary" onClick={() => setPreset('week')}>7 dias</Button><Button size="sm" variant="secondary" onClick={() => setPreset('month')}>Este mês</Button></div>
      <label className="grid gap-1 text-xs font-medium">De<Input type="date" value={from} onChange={event => setFrom(event.target.value)} className="h-9" /></label>
      <label className="grid gap-1 text-xs font-medium">Até<Input type="date" value={to} onChange={event => setTo(event.target.value)} className="h-9" /></label>
      <Button size="sm" onClick={load} disabled={loading}>{loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Atualizar</Button>
    </CardContent></Card>

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([label, value, hint]) => <Card key={label}><CardContent className="p-4"><p className="text-xs font-medium text-muted-foreground">{label}</p><p className="mt-1 text-xl font-bold">{money(value)}</p><p className="mt-1 text-xs text-muted-foreground">{hint}</p></CardContent></Card>)}</div>

    <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><CalendarRange className="h-4 w-4" />Faturamento líquido por dia</CardTitle></CardHeader><CardContent>
      {daily.length ? <div className="flex min-h-44 items-end gap-2 overflow-x-auto pb-1">{daily.map(day => <div key={day.label} className="flex min-w-14 flex-1 flex-col items-center gap-2"><span className="text-[10px] font-medium">{money(day.value)}</span><div className="w-full rounded-t-lg bg-primary/80" style={{ height: `${Math.max(8, day.value / maxDaily * 120)}px` }} title={`${day.count} pedido(s)`} /><span className="text-xs text-muted-foreground">{day.label}</span></div>)}</div> : <p className="py-10 text-center text-sm text-muted-foreground">Nenhuma venda paga ou entregue neste período.</p>}
    </CardContent></Card>

    <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><ReceiptText className="h-4 w-4" />Detalhamento ({rows.length} pedidos)</CardTitle></CardHeader><CardContent className="p-0">
      <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="bg-muted/60 text-left text-xs"><tr>{['Pedido','Data','Método','Bruto','Entrega','Plataforma','Gateway','Estorno','Líquido'].map(title => <th key={title} className="p-3 font-semibold">{title}</th>)}</tr></thead><tbody>
        {rows.map(row => <tr key={row.order_id} className="border-t"><td className="p-3 font-mono">#{row.order_id.slice(0,8).toUpperCase()}</td><td className="p-3">{new Date(row.created_at).toLocaleString('pt-BR')}</td><td className="p-3">{methodLabel[row.payment_method || ''] || row.payment_method || '—'}</td><td className="p-3">{money(row.gross_total)}</td><td className="p-3">{money(row.delivery_fee)}</td><td className="p-3">{money(row.platform_fee)}</td><td className="p-3">{money(row.provider_fee)}</td><td className="p-3">{money(row.refunds)}</td><td className="p-3 font-semibold text-primary">{money(row.store_net)}</td></tr>)}
      </tbody></table></div>
    </CardContent></Card>
  </div>;
}
