import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Wallet, ArrowDownToLine, Clock, CheckCircle2, XCircle,
  AlertCircle, Loader2, ChevronDown, ChevronUp, RefreshCw
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import withdrawalService, { Withdrawal, STATUS_LABELS, STATUS_COLORS } from '@/services/withdrawalService';

const PIX_KEY_TYPES = [
  { value: 'cpf',    label: 'CPF' },
  { value: 'cnpj',   label: 'CNPJ' },

];

function formatPrice(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatDate(d?: string) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('pt-BR', {
    day: '2-digit', month: '2-digit', year: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
}

export default function WithdrawalPage() {
  const { user } = useAuth();
  const [balance, setBalance] = useState(0);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form
  const [amount, setAmount] = useState('');
  const [pixKeyType, setPixKeyType] = useState('');
  const [pixKey, setPixKey] = useState('');
  const [showForm, setShowForm] = useState(false);

  // Saved pix key from profile
  const [savedPixKey, setSavedPixKey] = useState<{ key: string; type: string } | null>(null);
  const [accountType, setAccountType] = useState<string>('');
  const [merchantPixDocument, setMerchantPixDocument] = useState<'cpf'|'cnpj'>('cnpj');
  const [financialSummary,setFinancialSummary] = useState<{gross_cents:number;commission_cents:number;net_earned_cents:number;processing_surcharge_cents:number;completed_order_count:number;provider_fee_actual_confirmed:boolean}|null>(null);
  const load = async () => {
    setIsLoading(true);
    try {
      const { withdrawals: list, balance: bal } = await withdrawalService.getMyWithdrawals();
      setWithdrawals(list);
      setBalance(bal);

      // Tentar pré-preencher chave PIX salva (entregador ou empresa)
      if (user) {
        const { data: userAccount } = await supabase.from('users').select('user_type').eq('id', user.id).maybeSingle();
        setAccountType(userAccount?.user_type || '');
        const { data: courier } = await supabase
          .from('couriers')
          .select('id,pix_key,pix_key_type')
          .eq('user_id', user.id)
          .maybeSingle();

        if (courier?.pix_key) {
          if (courier.pix_key_type === 'cpf') { setSavedPixKey({ key: courier.pix_key, type: 'cpf' }); setPixKey(courier.pix_key); setPixKeyType('cpf'); }
        } else {
          // Tentar empresa
          const { data: company } = await supabase
            .from('companies')
            .select('pix_key, pix_key_type, registration_document_type, cnpj')
            .eq('owner_id', user.id)
            .maybeSingle();

          if (company) {
            const docType = (company as any).registration_document_type === 'cpf' ? 'cpf' : 'cnpj';
            const doc = docType === 'cpf' ? (await supabase.from('users').select('cpf').eq('id',user.id).maybeSingle()).data?.cpf : company.cnpj;
            setMerchantPixDocument(docType);
            setPixKeyType(docType);
            setPixKey(String(doc || '').replace(/\D/g, ''));
            if (doc) setSavedPixKey({key: String(doc), type: docType});
          }
        }
        const {data:breakdown,error:summaryError}=await (supabase as any).rpc('ce_my_central_wallet_summary');
        if (!summaryError && breakdown) setFinancialSummary(breakdown);
      }
    } catch (err: any) {
      toast.error(err.message || 'Erro ao carregar dados');
    } finally {
      setIsLoading(false);
    }
  };


  useEffect(() => { load(); }, [user]);

  const handleSubmit = async () => {
    const numAmount = Number(amount.replace(',', '.'));
    const minimum = accountType === 'courier' ? 50 : accountType === 'company' ? 100 : Infinity;
    if (!numAmount || numAmount <= 0) {
      toast.error('Informe um valor maior que zero');
      return;
    }
    if (numAmount < minimum || balance < minimum) {
      toast.error(`O saque mínimo para ${accountType === 'courier' ? 'entregadores' : 'lojas'} é ${formatPrice(minimum)}.`);
      return;
    }
    if ((accountType === 'courier' && pixKeyType !== 'cpf') || (accountType === 'company' && pixKeyType !== merchantPixDocument)) {
      toast.error('A chave Pix deve ser o CPF ou CNPJ registrado do próprio titular da carteira.');
      return;
    }
    if (!pixKeyType || !pixKey.trim()) {
      toast.error('Informe sua chave PIX');
      return;
    }

    setIsSubmitting(true);
    try {
      await withdrawalService.requestWithdrawal({
        amount:       numAmount,
        pix_key:      pixKey.trim(),
        pix_key_type: pixKeyType,
      });
      toast.success('Solicitação registrada. A equipe validará a carteira e o saldo antes de enviar o PIX.');
      setAmount('');
      setShowForm(false);
      load();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao solicitar saque');
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasPending = withdrawals.some(w => ['pending', 'approved', 'processing'].includes(w.status));

  if (isLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="container py-4 pb-24 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-lg font-bold text-foreground">Minha Carteira</h1>
        <Button variant="ghost" size="icon" onClick={load}>
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      <Card><CardContent className="pt-4 text-sm text-muted-foreground">
        <p className="font-semibold text-foreground">Recebimento centralizado — AbacatePay</p>
        <p>O pagamento entra na conta principal do Cidade Express. A carteira registra apenas seus ganhos líquidos após a entrega. O saque Pix exige aprovação administrativa e chave {accountType === 'courier' || merchantPixDocument === 'cpf' ? 'CPF' : 'CNPJ'} do titular.</p>
      </CardContent></Card>

      {/* Saldo */}
      <Card className="border-primary/30 bg-primary/5">
        <CardContent className="pt-5 pb-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Saldo interno disponível</p>
              <p className="text-3xl font-bold text-foreground">{formatPrice(balance)}</p>
            </div>
            <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-primary/10">
              <Wallet className="h-7 w-7 text-primary" />
            </div>
          </div>

          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">Pagamentos Pix: tarifa de R$ 0,80 por transação acrescida ao checkout do cliente. Ela não é descontada duas vezes da sua carteira. Para lojas, cada saque solicitado prevê R$ 0,80 de tarifa de transferência Pix, descontada do valor enviado ao titular. Essa tarifa é destinada à instituição de pagamento, não ao Cidade Express. A tarifa efetiva do provedor pode variar e é conciliada separadamente.</p>

          <Button
            className="mt-4 w-full"
            onClick={() => setShowForm(v => !v)}
            disabled={balance < (accountType === 'courier' ? 50 : 100) || hasPending}
          >
            <ArrowDownToLine className="mr-2 h-4 w-4" />
            {hasPending ? 'Saque em andamento' : 'Solicitar Saque'}
            {showForm ? <ChevronUp className="ml-2 h-4 w-4" /> : <ChevronDown className="ml-2 h-4 w-4" />}
          </Button>

          {balance < (accountType === 'courier' ? 50 : 100) && !hasPending && (
            <p className="mt-2 text-center text-xs text-muted-foreground">
              {`Você pode solicitar um saque quando acumular ${formatPrice(accountType === 'courier' ? 50 : 100)} de saldo interno disponível.`}
            </p>
          )}
        </CardContent>
      </Card>

      {financialSummary && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Demonstrativo de ganhos — pedidos centralizados</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 text-sm">
            <div><p className="text-xs text-muted-foreground">Bruto reconhecido</p><strong>{formatPrice(financialSummary.gross_cents / 100)}</strong></div>
            <div><p className="text-xs text-muted-foreground">Comissão Cidade Express</p><strong>{formatPrice(financialSummary.commission_cents / 100)}</strong></div>
            <div><p className="text-xs text-muted-foreground">Líquido reconhecido</p><strong className="text-success">{formatPrice(financialSummary.net_earned_cents / 100)}</strong></div>
            <div><p className="text-xs text-muted-foreground">Taxa cobrada no checkout</p><strong>{formatPrice(financialSummary.processing_surcharge_cents / 100)}</strong></div>
            <p className="col-span-2 text-xs text-muted-foreground">{financialSummary.completed_order_count} pedido(s) concluído(s) desde a centralização. Taxa de checkout não equivale necessariamente à tarifa real do provedor; a tarifa efetiva depende de conciliação. Os saques Pix podem ter tarifa própria informada na operação.</p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-4 text-xs text-muted-foreground space-y-1.5">
          <p className="font-semibold text-foreground">Como funciona</p>
          <p>1. O pagamento integral entra na conta principal da AbacatePay. Não há split externo.</p>
          <p>2. Após a conclusão e a validação da entrega, a loja recebe o líquido de produtos (descontada a comissão), e o entregador recebe o frete líquido na carteira interna. A taxa de processamento fica separada.</p>
          <p>3. O saque é solicitado a partir de <b>R$ 50,00 (entregadores)</b> ou <b>R$ 100,00 (lojas)</b>, considerando apenas valores disponíveis.</p>
          <p>4. O saque fica <b>pendente</b> até a aprovação da equipe Cidade Express; o sistema confirma a disponibilidade e a carteira antes de processar o repasse.</p>
          <p>5. Para lojas: a tarifa bancária prevista de <b>R$ 0,80 por solicitação</b> é descontada do Pix recebido, sem aumentar o valor debitado da carteira. Não é receita do Cidade Express.</p>
          <p>6. O processamento Pix exige confirmação do provedor; transferências inconclusivas são conciliadas antes de qualquer nova tentativa.</p>
          <p className="text-[11px]">No Pix, há cobrança de R$ 0,80 por transação ao cliente no checkout. Esse acréscimo não é descontado novamente dos ganhos da loja ou do entregador; tarifas efetivamente cobradas pelo provedor dependem de conciliação.</p>
        </CardContent>
      </Card>

      {/* Formulário de saque */}
      <AnimatePresence>
        {showForm && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
          >
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">Nova solicitação de saque</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Valor */}
                <div className="space-y-1">
                  <Label>Valor (R$)</Label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">R$</span>
                    <Input
                      type="number"
                      min={accountType === 'courier' ? 50 : 100}
                      max={balance}
                      step={0.01}
                      value={amount}
                      onChange={e => setAmount(e.target.value)}
                      className="pl-9"
                      placeholder="0,00"
                    />
                  </div>
                  <div className="flex gap-2 mt-1">
                    {[50, 100, 200].filter(v => v <= balance && v >= (accountType === 'courier' ? 50 : 100)).map(v => (
                      <button
                        key={v}
                        onClick={() => setAmount(String(v))}
                        className="rounded-md border px-2 py-0.5 text-xs hover:bg-secondary"
                      >
                        {formatPrice(v)}
                      </button>
                    ))}
                    {balance >= (accountType === 'courier' ? 50 : 100) && (
                      <button
                        onClick={() => setAmount(balance.toFixed(2))}
                        className="rounded-md border px-2 py-0.5 text-xs hover:bg-secondary"
                      >
                        Tudo ({formatPrice(balance)})
                      </button>
                    )}
                  </div>
                </div>

                {/* Chave PIX */}
                <div className="space-y-2">
                  <Label>Tipo de chave PIX</Label>
                  <Select value={pixKeyType} onValueChange={setPixKeyType}>
                    <SelectTrigger>
                      <SelectValue placeholder="Selecione" />
                    </SelectTrigger>
                    <SelectContent>
                      {PIX_KEY_TYPES.filter(t => accountType === 'courier' ? t.value==='cpf' : t.value===merchantPixDocument).map(t => (
                        <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label>Chave PIX</Label>
                  <Input
                    value={pixKey}
                    onChange={e => setPixKey(e.target.value)}
                    placeholder="Sua chave PIX"
                  />
                  {savedPixKey && (
                    <p className="text-xs text-muted-foreground">
                      Chave salva no cadastro: {savedPixKey.key}
                    </p>
                  )}
                </div>

                {accountType === 'company' && Number(amount.replace(',', '.')) >= 100 && (
                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs space-y-1">
                    <p>Valor reservado da carteira: <b>{formatPrice(Number(amount.replace(',', '.')))}</b></p>
                    <p>Tarifa bancária prevista: <b>− R$ 0,80</b></p>
                    <p>Valor previsto na chave Pix: <b>{formatPrice(Math.max(0, Number(amount.replace(',', '.')) - 0.80))}</b></p>
                    <p className="text-muted-foreground">Tarifa da transferência destinada ao banco/provedor, não ao Cidade Express. O custo efetivo pode variar conforme a tabela da AbacatePay.</p>
                  </div>
                )}
                <div className="rounded-lg bg-warning/10 p-3 flex gap-2 text-xs text-warning-foreground">
                  <AlertCircle className="h-4 w-4 shrink-0 text-warning mt-0.5" />
                  <span>
                    O saque mínimo é de R$ 50,00 para entregadores e R$ 100,00 para lojas. O destino será a chave Pix CPF/CNPJ do próprio titular cadastrada no Cidade Express. O pedido será analisado pela equipe Cidade Express. Após a aprovação,
                    o repasse será processado somente após validações financeiras e confirmação do provedor.
                  </span>
                </div>

                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setShowForm(false)} className="flex-1">
                    Cancelar
                  </Button>
                  <Button onClick={handleSubmit} disabled={isSubmitting} className="flex-1">
                    {isSubmitting
                      ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Enviando...</>
                      : 'Confirmar Saque'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Histórico */}
      <div>
        <h2 className="mb-3 text-sm font-semibold text-foreground">Histórico de Saques</h2>
        {withdrawals.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border bg-card p-8 text-center">
            <Wallet className="mb-3 h-10 w-10 text-muted-foreground/30" />
            <p className="text-sm text-muted-foreground">Nenhum saque solicitado ainda.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {withdrawals.map(w => (
              <Card key={w.id}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-mono text-xs text-muted-foreground">
                          #{w.id.slice(0, 8)}
                        </span>
                        <Badge className={`text-xs border ${STATUS_COLORS[w.status]}`}>
                          {STATUS_LABELS[w.status]}
                        </Badge>
                      </div>
                      <p className="text-lg font-bold">{formatPrice(Number(w.amount))}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        PIX {w.pix_key_type?.toUpperCase()}: {w.pix_key}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      {w.status === 'completed'
                        ? <CheckCircle2 className="h-5 w-5 text-success" />
                        : w.status === 'failed' || w.status === 'rejected'
                        ? <XCircle className="h-5 w-5 text-destructive" />
                        : <Clock className="h-5 w-5 text-warning" />
                      }
                      <p className="text-xs text-muted-foreground mt-1">
                        {formatDate(w.requested_at)}
                      </p>
                    </div>
                  </div>

                  {(w.failure_reason || w.rejection_reason) && (
                    <div className="mt-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                      {w.failure_reason || w.rejection_reason}
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
