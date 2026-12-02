import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Route, Save, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

type Flags = {
  multigateway_enabled: boolean;
  abacatepay_enabled: boolean;
  intelligent_routing_enabled: boolean;
  shadow_mode: boolean;
};

type Fee = {
  id: string; provider: string; method: string; installments: number; version: string;
  fixed_cents: number; percent_bps: number; split_per_recipient_cents: number;
  withdrawal_cents: number; transfer_cents: number; receivable_days: number;
  contracted: boolean; enabled: boolean; valid_from: string; reference_source?: string | null;
};

type Decision = {
  id: string; created_at: string; order_id: string; method: string; amount_cents: number;
  selected_provider: string; economic_winner: string; shadow_mode: boolean; reason: string;
  estimated_savings_cents: number; quotes: Array<{provider:string; totalCostCents:number|null; reasons:string[]}>;
};

const defaults: Flags = { multigateway_enabled: false, abacatepay_enabled: false,
  intelligent_routing_enabled: false, shadow_mode: true };
const money = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function AdminPaymentIntelligence() {
  const db = supabase as any;
  const [flags, setFlags] = useState<Flags>(defaults);
  const [fees, setFees] = useState<Fee[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [checkingAbacate,setCheckingAbacate]=useState(false);
  const [abacateStatus,setAbacateStatus]=useState<{environment:string;store?:{name?:string};apiKeyValid?:boolean;webhookSecretConfigured?:boolean;webhook?:{registered?:boolean}}|null>(null);
  const [draft, setDraft] = useState({ provider: 'asaas', method: 'PIX', installments: 1,
    version: '', fixed_cents: 0, percent_bps: 0, split_per_recipient_cents: 0,
    withdrawal_cents: 0, transfer_cents: 0, refund_cents: 0, receivable_days: 0,
    minimum_cents: 100, maximum_cents: '', valid_from: new Date().toISOString().slice(0, 16) });

  const load = useCallback(async () => {
    setLoading(true);
    const [flagResult, feeResult, decisionResult] = await Promise.all([
      db.from('payment_gateway_flags').select('*').eq('id', true).maybeSingle(),
      db.from('payment_gateway_fee_versions').select('*').order('provider').order('method').order('installments'),
      db.from('payment_routing_decisions').select('*').order('created_at', { ascending: false }).limit(50),
    ]);
    const error = flagResult.error || feeResult.error || decisionResult.error;
    if (error) toast.error(`Não foi possível carregar o multigateway: ${error.message}`);
    setFlags(flagResult.data || defaults); setFees(feeResult.data || []); setDecisions(decisionResult.data || []);
    setLoading(false);
  }, [db]);

  useEffect(() => { void load(); }, [load]);

  const saveFlags = async () => {
    if (!flags.shadow_mode && (!flags.multigateway_enabled || !flags.abacatepay_enabled || !flags.intelligent_routing_enabled)) {
      toast.error('O modo sombra só pode ser removido quando todas as flags estiverem habilitadas.'); return;
    }
    setSaving(true);
    const { error } = await db.from('payment_gateway_flags').update({ ...flags,
      updated_at: new Date().toISOString() }).eq('id', true);
    setSaving(false);
    if (error) toast.error(error.message); else toast.success('Flags financeiras salvas e auditadas.');
  };

  const saveFee = async (fee: Fee) => {
    setSaving(true);
    const payload = { fixed_cents: Number(fee.fixed_cents), percent_bps: Number(fee.percent_bps),
      split_per_recipient_cents: Number(fee.split_per_recipient_cents), withdrawal_cents: Number(fee.withdrawal_cents),
      transfer_cents: Number(fee.transfer_cents), receivable_days: Number(fee.receivable_days),
      contracted: fee.contracted, enabled: fee.enabled };
    const { error } = await db.from('payment_gateway_fee_versions').update(payload).eq('id', fee.id);
    setSaving(false);
    if (error) toast.error(error.message); else toast.success('Tabela versionada atualizada.');
  };

  const createFee = async () => {
    if (!draft.version.trim()) { toast.error('Informe uma versão imutável para a tabela.'); return; }
    setSaving(true);
    const { error } = await db.from('payment_gateway_fee_versions').insert({ ...draft,
      installments: Number(draft.installments), fixed_cents: Number(draft.fixed_cents),
      percent_bps: Number(draft.percent_bps), split_per_recipient_cents: Number(draft.split_per_recipient_cents),
      withdrawal_cents: Number(draft.withdrawal_cents), transfer_cents: Number(draft.transfer_cents),
      refund_cents: Number(draft.refund_cents), receivable_days: Number(draft.receivable_days),
      minimum_cents: Number(draft.minimum_cents), maximum_cents: draft.maximum_cents ? Number(draft.maximum_cents) : null,
      valid_from: new Date(draft.valid_from).toISOString(), contracted: false, enabled: false,
      reference_source: null,
    });
    setSaving(false);
    if (error) toast.error(error.message); else { toast.success('Nova versão criada desativada.'); void load(); }
  };

  const estimatedSavings = useMemo(() => decisions.reduce((sum, item) => sum + Number(item.estimated_savings_cents || 0), 0), [decisions]);
  const mutateFee = (id: string, field: keyof Fee, value: number | boolean) =>
    setFees(current => current.map(item => item.id === id ? { ...item, [field]: value } : item));
  const checkAbacatePay=async(registerWebhook=false)=>{setCheckingAbacate(true);const {data,error}=await supabase.functions.invoke('abacatepay-setup',{body:{action:registerWebhook?'register-webhook':'status'}});setCheckingAbacate(false);if(error){toast.error(error.message||'Não foi possível validar a AbacatePay.');return;}setAbacateStatus(data);toast.success(registerWebhook?'Webhook de produção registrado.':'Chave AbacatePay validada.');};

  return <div className="container py-6 space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="font-display text-2xl font-bold">Inteligência de Pagamentos</h1>
        <p className="text-sm text-muted-foreground">Roteamento backend, tarifas contratadas e trilha de decisão.</p></div>
      <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className="mr-2 h-4 w-4"/>Atualizar</Button>
    </div>

    <Card className="border-amber-300"><CardContent className="pt-6 flex gap-3 text-sm">
      <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0"/><p>AbacatePay permanece bloqueada para cobranças reais até homologação de subcontas, split Pix, webhook, tabela contratual e pedido com entregador ainda não designado. Tarifa pública é apenas referência.</p>
    </CardContent></Card>

    <Card><CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5"/>Conexão AbacatePay</CardTitle></CardHeader><CardContent className="space-y-3">
      <p className="text-sm text-muted-foreground">A chave privada permanece somente nos Secrets do Supabase. Este diagnóstico confirma a conta pela API oficial sem mostrar a credencial.</p>
      {abacateStatus&&<div className="rounded-lg border bg-muted/40 p-3 text-sm"><p><b>Conta:</b> {abacateStatus.store?.name||'validada'}</p><p><b>Ambiente:</b> {abacateStatus.environment}</p><p><b>Chave:</b> {abacateStatus.apiKeyValid?'válida':'não validada'} · <b>secret do webhook:</b> {abacateStatus.webhookSecretConfigured?'configurado':'pendente'}</p>{abacateStatus.webhook?.registered&&<p className="font-medium text-emerald-700">Webhook registrado com sucesso.</p>}</div>}
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={checkingAbacate} onClick={()=>void checkAbacatePay(false)}>{checkingAbacate?'Validando...':'Validar chave e conta'}</Button><Button disabled={checkingAbacate||!abacateStatus?.webhookSecretConfigured} onClick={()=>void checkAbacatePay(true)}>Registrar webhook de produção</Button></div>
    </CardContent></Card>

    <div className="grid gap-4 md:grid-cols-3">
      <Card><CardHeader><CardTitle className="text-sm">Decisões observadas</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{decisions.length}</CardContent></Card>
      <Card><CardHeader><CardTitle className="text-sm">Economia estimada (sombra)</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{money(estimatedSavings)}</CardContent></Card>
      <Card><CardHeader><CardTitle className="text-sm">Situação</CardTitle></CardHeader><CardContent><Badge variant={flags.shadow_mode ? 'secondary' : 'default'}>{flags.shadow_mode ? 'Modo sombra' : 'Roteamento ativo'}</Badge></CardContent></Card>
    </div>

    <Card><CardHeader><CardTitle className="flex items-center gap-2"><Route className="h-5 w-5"/>Flags de ativação</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {([['multigateway_enabled','Multigateway'],['abacatepay_enabled','AbacatePay'],['intelligent_routing_enabled','Roteamento inteligente'],['shadow_mode','Modo sombra']] as const).map(([key,label]) =>
          <Label key={key} className="flex items-center justify-between rounded border p-3"><span>{label}</span>
            <input type="checkbox" checked={flags[key]} onChange={event => setFlags({...flags,[key]:event.target.checked})} className="h-4 w-4"/></Label>)}
        <Button onClick={() => void saveFlags()} disabled={saving}><Save className="mr-2 h-4 w-4"/>Salvar flags</Button>
      </CardContent></Card>

    <Card><CardHeader><CardTitle>Nova tabela contratual</CardTitle></CardHeader><CardContent className="space-y-3">
      <div className="grid gap-3 md:grid-cols-4">
        <Label>Provedor<select className="mt-1 h-10 w-full rounded border bg-background px-3" value={draft.provider} onChange={e=>setDraft({...draft,provider:e.target.value})}><option value="asaas">Asaas</option><option value="abacatepay">AbacatePay</option></select></Label>
        <Label>Método<select className="mt-1 h-10 w-full rounded border bg-background px-3" value={draft.method} onChange={e=>setDraft({...draft,method:e.target.value})}><option>PIX</option><option>CREDIT_CARD</option><option>BOLETO</option></select></Label>
        <Label>Parcelas<Input type="number" min="1" max="12" value={draft.installments} onChange={e=>setDraft({...draft,installments:Number(e.target.value)})}/></Label>
        <Label>Versão<Input placeholder="contrato-2026-11" value={draft.version} onChange={e=>setDraft({...draft,version:e.target.value})}/></Label>
        <Label>Fixa (centavos)<Input type="number" min="0" value={draft.fixed_cents} onChange={e=>setDraft({...draft,fixed_cents:Number(e.target.value)})}/></Label>
        <Label>Percentual (bps)<Input type="number" min="0" max="9999" value={draft.percent_bps} onChange={e=>setDraft({...draft,percent_bps:Number(e.target.value)})}/></Label>
        <Label>Split/recebedor (¢)<Input type="number" min="0" value={draft.split_per_recipient_cents} onChange={e=>setDraft({...draft,split_per_recipient_cents:Number(e.target.value)})}/></Label>
        <Label>Saque (¢)<Input type="number" min="0" value={draft.withdrawal_cents} onChange={e=>setDraft({...draft,withdrawal_cents:Number(e.target.value)})}/></Label>
        <Label>Transferência (¢)<Input type="number" min="0" value={draft.transfer_cents} onChange={e=>setDraft({...draft,transfer_cents:Number(e.target.value)})}/></Label>
        <Label>Estorno (¢)<Input type="number" min="0" value={draft.refund_cents} onChange={e=>setDraft({...draft,refund_cents:Number(e.target.value)})}/></Label>
        <Label>Recebimento (dias)<Input type="number" min="0" value={draft.receivable_days} onChange={e=>setDraft({...draft,receivable_days:Number(e.target.value)})}/></Label>
        <Label>Mínimo (¢)<Input type="number" min="1" value={draft.minimum_cents} onChange={e=>setDraft({...draft,minimum_cents:Number(e.target.value)})}/></Label>
        <Label>Máximo (¢, opcional)<Input type="number" min="1" value={draft.maximum_cents} onChange={e=>setDraft({...draft,maximum_cents:e.target.value})}/></Label>
        <Label>Vigência<Input type="datetime-local" value={draft.valid_from} onChange={e=>setDraft({...draft,valid_from:e.target.value})}/></Label>
      </div>
      <p className="text-xs text-muted-foreground">A nova versão nasce desativada e não contratada. Revise o contrato antes de marcar ambas as opções.</p>
      <Button onClick={()=>void createFee()} disabled={saving}>Criar versão</Button>
    </CardContent></Card>

    <Card><CardHeader><CardTitle>Gateways de pagamento — tarifas versionadas</CardTitle></CardHeader><CardContent className="overflow-x-auto">
      <table className="w-full text-sm"><thead><tr className="border-b text-left">
        <th className="p-2">Provedor / método</th><th className="p-2">Versão</th><th className="p-2">Fixa (¢)</th><th className="p-2">Percentual (bps)</th><th className="p-2">Split (¢)</th><th className="p-2">Saque (¢)</th><th className="p-2">Prazo</th><th className="p-2">Estado</th><th/>
      </tr></thead><tbody>{fees.map(fee => <tr key={fee.id} className="border-b align-top">
        <td className="p-2 font-medium">{fee.provider}<br/><span className="text-muted-foreground">{fee.method} {fee.installments}x</span></td>
        <td className="p-2">{fee.version}</td>
        {(['fixed_cents','percent_bps','split_per_recipient_cents','withdrawal_cents','receivable_days'] as const).map(field =>
          <td className="p-2" key={field}><Input className="w-24" type="number" min="0" value={fee[field]} onChange={event => mutateFee(fee.id,field,Number(event.target.value))}/></td>)}
        <td className="p-2 space-y-2"><Label className="flex gap-2"><input type="checkbox" checked={fee.contracted} onChange={event=>mutateFee(fee.id,'contracted',event.target.checked)}/>Contratada</Label><Label className="flex gap-2"><input type="checkbox" checked={fee.enabled} onChange={event=>mutateFee(fee.id,'enabled',event.target.checked)}/>Ativa</Label></td>
        <td className="p-2"><Button size="sm" variant="outline" onClick={()=>void saveFee(fee)} disabled={saving}>Salvar</Button></td>
      </tr>)}</tbody></table>
      {!fees.length && <p className="py-6 text-center text-muted-foreground">Nenhuma tabela cadastrada.</p>}
    </CardContent></Card>

    <Card><CardHeader><CardTitle>Histórico do roteador</CardTitle></CardHeader><CardContent className="space-y-3">
      {decisions.map(item => <div key={item.id} className="rounded border p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-600"/><strong>{money(item.amount_cents)} · {item.method}</strong>
          <Badge variant="outline">real: {item.selected_provider}</Badge><Badge variant="secondary">menor custo: {item.economic_winner}</Badge>
          {item.shadow_mode && <Badge>shadow</Badge>}</div>
        <p className="mt-2 text-muted-foreground">{item.reason} · pedido {item.order_id.slice(0,8)} · economia estimada {money(item.estimated_savings_cents)}</p>
        <div className="mt-2 grid gap-2 md:grid-cols-2">{(item.quotes || []).map(quote => <div key={quote.provider} className="rounded bg-muted p-2">{quote.provider}: {quote.totalCostCents == null ? 'inelegível' : money(quote.totalCostCents)}{quote.reasons?.length ? ` — ${quote.reasons.join(', ')}` : ''}</div>)}</div>
      </div>)}
      {!decisions.length && <p className="text-muted-foreground">O histórico aparecerá depois das primeiras execuções em modo sombra.</p>}
    </CardContent></Card>
  </div>;
}
