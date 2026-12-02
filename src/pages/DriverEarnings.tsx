import { useState, useEffect } from 'react';
import { DollarSign, TrendingUp, TrendingDown, Calendar, Loader2, Wallet } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';

interface DayEarning {
  date: string;
  label: string;
  amount: number;
  deliveries: number;
}

function formatPrice(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatDateLabel(dateStr: string): string {
  const date = new Date(dateStr + 'T00:00:00');
  const todayStr = new Date().toISOString().slice(0, 10);
  const yestDate = new Date();
  yestDate.setDate(yestDate.getDate() - 1);
  const yestStr = yestDate.toISOString().slice(0, 10);

  if (dateStr === todayStr) return 'Hoje';
  if (dateStr === yestStr) return 'Ontem';
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

export default function DriverEarnings() {
  const { user } = useAuth();
  const [earnings, setEarnings] = useState<DayEarning[]>([]);
  const [totalWeek, setTotalWeek] = useState(0);
  const [totalLastWeek, setTotalLastWeek] = useState(0);
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [pendingReserve, setPendingReserve] = useState<number | null>(null);
  const [pendingReserveCount, setPendingReserveCount] = useState(0);
  const [awaitingProviderTransfer, setAwaitingProviderTransfer] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!user) return;

    const load = async () => {
      setIsLoading(true);
      try {
        // Créditos de frete reservados pela plataforma não são saldo disponível para saque.
        const {data:reserved,error:reserveError}=await (supabase as any).rpc('ce_my_delivery_reserve_summary');
        if(!reserveError && reserved){
          setPendingReserve(Number(reserved.pending_cents || 0)/100);
          setPendingReserveCount(Number(reserved.pending_count || 0));
          setAwaitingProviderTransfer(Number(reserved.awaiting_provider_transfer_cents || 0)/100);
        } else if(reserveError) console.warn('Reservas de frete indisponíveis',reserveError);
        // 1. Buscar carteira do usuário
        const { data: wallet } = await supabase
          .from('wallets')
          .select('id, balance')
          .eq('user_id', user.id)
          .maybeSingle();

        if (wallet) {
          setWalletBalance(Number(wallet.balance));

          // 2. Buscar movimentações de crédito das últimas 2 semanas
          const twoWeeksAgo = new Date();
          twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);

          const { data: txs } = await supabase
            .from('wallet_transactions')
            .select('amount, created_at, order_id')
            .eq('wallet_id', wallet.id)
            .eq('type', 'credit')
            .eq('status', 'completed')
            .gte('created_at', twoWeeksAgo.toISOString())
            .order('created_at', { ascending: false });

          if (txs && txs.length > 0) {
            // Agrupar por dia
            const byDay: Record<string, { amount: number; deliveries: number }> = {};
            txs.forEach((tx) => {
              const day = tx.created_at.slice(0, 10);
              if (!byDay[day]) byDay[day] = { amount: 0, deliveries: 0 };
              byDay[day].amount += Number(tx.amount);
              byDay[day].deliveries += tx.order_id ? 1 : 0;
            });

            const sevenDaysAgo = new Date();
            sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

            const last7: DayEarning[] = [];
            let weekSum = 0;
            let lastWeekSum = 0;

            for (const [date, val] of Object.entries(byDay)) {
              const d = new Date(date + 'T00:00:00');
              if (d >= sevenDaysAgo) {
                weekSum += val.amount;
                last7.push({ date, label: formatDateLabel(date), ...val });
              } else {
                lastWeekSum += val.amount;
              }
            }

            last7.sort((a, b) => b.date.localeCompare(a.date));
            setEarnings(last7);
            setTotalWeek(weekSum);
            setTotalLastWeek(lastWeekSum);
          }
        }
      } finally {
        setIsLoading(false);
      }
    };

    load();
  }, [user]);

  const weekVariation = totalLastWeek > 0
    ? ((totalWeek - totalLastWeek) / totalLastWeek) * 100
    : null;

  if (isLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="container py-4 space-y-4">
      <h1 className="font-display text-lg font-bold text-foreground">Ganhos</h1>

      {/* Saldo registrado internamente (saque sujeito à conciliação com o provedor) */}
      {walletBalance !== null && (
        <div className="rounded-xl border bg-card p-4 flex items-center gap-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-success/10">
            <Wallet className="h-5 w-5 text-success" />
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Saldo registrado internamente (saque sujeito à conciliação com o provedor)</p>
            <p className="text-xl font-bold text-foreground">{formatPrice(walletBalance)}</p>
          </div>
        </div>
      )}

      {pendingReserve !== null && pendingReserve > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <p className="text-xs font-semibold">Fretes ainda não creditados na carteira</p>
          <p className="text-xl font-bold">{formatPrice(pendingReserve)}</p>
          <p className="mt-1 text-xs">{pendingReserveCount} entrega(s) em reserva. Estes fretes ainda não foram creditados. O limite mínimo é aplicado ao saque, não ao reconhecimento do frete.</p>
        </div>
      )}

      {awaitingProviderTransfer !== null && awaitingProviderTransfer > 0 && (
        <div className="rounded-xl border p-4 text-sm">
          <p className="font-semibold">Fretes ainda não transferidos por PIX ao titular</p>
          <p className="text-lg font-bold">{formatPrice(awaitingProviderTransfer)}</p>
          <p className="text-xs text-muted-foreground">O saldo de pagamentos fica centralizado na AbacatePay. Seu saldo interno não significa saque efetuado. A retirada requer aprovação, mínimo de R$ 50 e Pix na sua chave CPF.</p>
        </div>
      )}
      {/* Resumo da semana */}
      <div className="rounded-xl border bg-card p-4">
        <p className="text-xs text-muted-foreground">Créditos liberados nos últimos 7 dias</p>
        <p className="text-2xl font-bold text-foreground">{formatPrice(totalWeek)}</p>
        {weekVariation !== null && (
          <div className={`mt-2 flex items-center gap-1 text-xs ${weekVariation >= 0 ? 'text-success' : 'text-destructive'}`}>
            {weekVariation >= 0
              ? <TrendingUp className="h-3 w-3" />
              : <TrendingDown className="h-3 w-3" />
            }
            {weekVariation >= 0 ? '+' : ''}{weekVariation.toFixed(1)}% comparado à semana anterior
          </div>
        )}
      </div>

      {/* Histórico por dia */}
      <div>
        <h2 className="mb-3 font-display text-sm font-semibold text-foreground">Histórico (7 dias)</h2>

        {earnings.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border bg-card p-8 text-center">
            <DollarSign className="mb-3 h-10 w-10 text-muted-foreground/30" />
            <p className="text-sm text-muted-foreground">Nenhum crédito liberado nos últimos 7 dias.</p>
            <p className="text-xs text-muted-foreground mt-1">Complete entregas para ver seu histórico aqui.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {earnings.map((e) => (
              <div key={e.date} className="flex items-center justify-between rounded-xl border bg-card p-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-secondary">
                    <Calendar className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">{e.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {e.deliveries} entrega{e.deliveries !== 1 ? 's' : ''}
                    </p>
                  </div>
                </div>
                <span className="text-sm font-bold text-success">{formatPrice(e.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
