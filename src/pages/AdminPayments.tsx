import { useCallback, useEffect, useMemo, useState } from 'react';
import { CreditCard, ShieldCheck, RefreshCw, CheckCircle2, AlertTriangle, Send } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

type Receivable = {
  id: string;
  order_id: string;
  payment_id: string;
  recipient_type: 'store' | 'courier' | 'platform';
  company_id: string | null;
  courier_id: string | null;
  amount_cents: number;
  status: string;
  confirmed_at: string;
};
const brl = (amount: number) => (amount / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const statusLabel: Record<string, string> = {
  AWAITING_COURIER: 'Aguardando entregador',
  AWAITING_WALLET: 'Aguardando carteira / chave Pix',
  AWAITING_PROVIDER_TRANSFER: 'Aguardando repasse pelo provedor',
  REVIEW_REQUIRED: 'Revisão financeira',
  SETTLED: 'Repasse confirmado',
  REVERSED: 'Estornado',
};

export default function AdminPayments() {
  const [rows, setRows] = useState<Receivable[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<Record<string, { text:string; eligible:boolean }>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await (supabase as any).rpc('ce_admin_card_receivables', { p_limit: 100 });
      if (error) throw error;
      setRows((data || []) as Receivable[]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível consultar repasses');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const totals = useMemo(() => ({
    pending: rows.filter(x => x.status !== 'SETTLED' && x.status !== 'REVERSED').reduce((n, x) => n + Number(x.amount_cents), 0),
    settled: rows.filter(x => x.status === 'SETTLED').reduce((n, x) => n + Number(x.amount_cents), 0),
  }), [rows]);

  const groups = useMemo(() => {
    const map = new Map<string, { role:'store'|'courier'; ownerId:string; total:number; count:number }>();
    rows.filter(row => row.status==='AWAITING_PROVIDER_TRANSFER' && row.recipient_type!=='platform')
      .forEach(row => {
        const ownerId = row.recipient_type==='store' ? row.company_id : row.courier_id;
        if (!ownerId) return;
        const key = `${row.recipient_type}:${ownerId}`;
        const existing = map.get(key) || {role:row.recipient_type as 'store'|'courier',ownerId,total:0,count:0};
        existing.total += Number(row.amount_cents); existing.count += 1;
        map.set(key,existing);
      });
    return Array.from(map.entries()).map(([key,group])=>({...group,key}));
  },[rows]);

  const invokeBatch = async (group: typeof groups[number], action: 'preflight' | 'reconcile' | 'send') => {
    setBusyId(group.key);
    try {
      if (action === 'send' && !window.confirm(`Confirma um único Pix para ${group.count} vendas, no total de ${brl(group.total)}? Confira o recebedor e o saldo disponível.`)) return;
      const {data,error} = await supabase.functions.invoke('ce-card-batch-payout', {
        body: { action, recipientType:group.role, ownerId:group.ownerId },
      });
      if(error||data?.success!==true)throw new Error(data?.message||error?.message||'Não foi possível processar o lote.');
      if(action==='preflight') {
        setPreview(prev=>({...prev,[group.key]:data.eligible ? {
          eligible:!data.insufficientFunds,
          text:`${data.numberOfSales} venda(s) · Repasse ${brl(data.amountCents)} · 1 tarifa ${brl(data.feeCents)} · Saída ${brl(data.grossCents)} · Saldo principal ${brl(data.providerBalanceCents)}${data.insufficientFunds?' · Saldo insuficiente':''}`
        }:{eligible:false,text:`Acumulado ${brl(data.availableCents)} de ${brl(data.minimumCents)} · Faltam ${brl(data.remainingCents)}`}}));
      } else {
        toast.success(data.settled?'Repasse agrupado confirmado':'Lote registrado para conciliação.');
        setPreview(prev=>({...prev,[group.key]:{eligible:false,text:'Consulte a conciliação antes de novo envio.'}}));
        await load();
      }
    }catch(error){toast.error(error instanceof Error?error.message:'Operação indisponível');}
    finally{setBusyId(null)}
  };

  return (
    <div className="min-h-screen bg-background px-3 py-4 md:px-6 space-y-4">
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold">Financeiro · AbacatePay</h1>
          <p className="text-sm text-muted-foreground">Repasse de cartão via Pix: obrigações por pedido, separadas do saldo disponível das carteiras.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw className="w-4 h-4 mr-2" /> Atualizar</Button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Card><CardHeader><CardTitle className="flex gap-2 items-center text-sm"><CreditCard className="h-4 w-4"/> Aguardando repasse / revisão</CardTitle></CardHeader><CardContent className="text-2xl font-semibold tabular-nums">{brl(totals.pending)}</CardContent></Card>
        <Card><CardHeader><CardTitle className="flex gap-2 items-center text-sm"><CheckCircle2 className="h-4 w-4"/> Repasses confirmados</CardTitle></CardHeader><CardContent className="text-2xl font-semibold tabular-nums">{brl(totals.settled)}</CardContent></Card>
      </div>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="h-4 w-4"/> Distribuição de vendas no cartão</CardTitle>
          <CardDescription>Os valores abaixo são direitos a receber; não são depósitos na subconta. O Pix envia dinheiro da plataforma para a chave bancária do titular. A comissão permanece com a plataforma.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="rounded-lg border px-3 py-2 flex items-start gap-2 text-xs text-muted-foreground"><AlertTriangle className="w-4 h-4 shrink-0" />Envios reais dependem de saldo disponível, permissão do provedor, chave Pix do próprio titular e habilitação financeira após homologação. Não reenvie operações indeterminadas.</div>
          <section className="space-y-3" aria-label="Repasses consolidados">
            <h3 className="font-semibold text-sm">Repasses agrupados por carteira</h3>
            <p className="text-xs text-muted-foreground">Uma transferência por recebedor, após acumular R$ 50,00 (entregadores) ou R$ 100,00 (lojas). O saldo ainda não liquidado não pode ser sacado.</p>
            {groups.map(group => {
              const min=group.role==='store'?10000:5000;
              const ready=group.total>=min;
              return <div key={group.key} className="rounded-xl border p-3 space-y-2">
                <div className="flex flex-wrap gap-2 justify-between items-center">
                  <strong className="text-sm">{group.role==='store'?'Loja':'Entregador'} · {brl(group.total)}</strong>
                  <span className="text-xs text-muted-foreground">{group.count} venda(s) · mínimo {brl(min)}</span>
                </div>
                {!ready&&<p className="text-xs text-muted-foreground">Acumule mais {brl(min-group.total)} para liberar o repasse.</p>}
                {preview[group.key]&&<p className="text-xs rounded-md bg-muted p-2">{preview[group.key].text}</p>}
                <div className="flex gap-2 flex-wrap">
                  <Button variant="outline" size="sm" disabled={busyId===group.key||!ready} onClick={()=>void invokeBatch(group,'preflight')}>Verificar lote e saldo</Button>
                  <Button variant="outline" size="sm" disabled={busyId===group.key} onClick={()=>void invokeBatch(group,'reconcile')}>Conciliar pendência</Button>
                  {preview[group.key]?.eligible && <Button size="sm" disabled={busyId===group.key} onClick={()=>void invokeBatch(group,'send')}><Send className="h-3 w-3 mr-1"/> Enviar Pix agrupado</Button>}
                </div>
              </div>;
            })}
            {!groups.length&&<p className="text-xs text-muted-foreground">Nenhum valor de cartão liberado para agrupamento.</p>}
          </section>
          <div className="border-t pt-3 space-y-2"><h3 className="text-sm font-semibold">Detalhamento das vendas</h3>
          {rows.map(row => {
            const key = row.payment_id + row.recipient_type;
            const role = row.recipient_type === 'store' ? 'Loja' : row.recipient_type === 'courier' ? 'Entregador' : 'Plataforma';
            return <div key={key} className="border rounded-lg p-3 text-sm space-y-2">
              <div className="flex flex-wrap justify-between gap-2 items-center"><strong>{role} · {brl(Number(row.amount_cents))}</strong><span className="text-xs text-muted-foreground">{statusLabel[row.status] || row.status}</span></div>
              <p className="text-xs text-muted-foreground">Pedido #{row.order_id.slice(0, 8)} · {new Date(row.confirmed_at).toLocaleString('pt-BR')}</p>

            </div>;
          })}
          {!loading && rows.length === 0 && <p className="text-sm text-center text-muted-foreground py-6">Nenhum repasse de cartão confirmado para exibir.</p>}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
