import { supabase } from '@/integrations/supabase/client';

async function notifyWithdrawalRequested(userIds: string[], withdrawalId: string, amount: number, userName: string) {
  if (!userIds.length) return;
  await supabase.from('notifications').insert(userIds.map(user_id => ({
    user_id, title: 'Nova solicitação de saque',
    message: `${userName} solicitou um saque de R$ ${amount.toFixed(2)}.`,
    type: 'withdrawal_requested', data: { withdrawalId, amount, userName }, read: false,
  })));
}

async function notifyWithdrawalProcessing(userId: string, amount: number) {
  await supabase.from('notifications').insert({
    user_id: userId, title: 'Saque em processamento',
    message: `Seu saque de R$ ${amount.toFixed(2)} está sendo processado.`,
    type: 'withdrawal_processing', data: { amount }, read: false,
  });
}

async function notifyWithdrawalRejected(userId: string, amount: number, reason: string) {
  await supabase.from('notifications').insert({
    user_id: userId, title: 'Saque rejeitado',
    message: `Seu saque de R$ ${amount.toFixed(2)} foi rejeitado. Motivo: ${reason}`,
    type: 'withdrawal_rejected', data: { amount, reason }, read: false,
  });
}

export interface WithdrawalRequest {
  amount: number;
  pix_key: string;
  pix_key_type: string;
}

export interface Withdrawal {
  id: string;
  user_id: string;
  wallet_id?: string;
  amount: number;
  status: 'pending' | 'approved' | 'processing' | 'completed' | 'rejected' | 'failed';
  user_type?: string;
  pix_key?: string;
  pix_key_type?: string;
  gateway_transfer_id?: string;
  failure_reason?: string;
  rejection_reason?: string;
  notes?: string;
  requested_at?: string;
  processed_at?: string;
  completed_at?: string;
  processed_by?: string;
  user?: { name: string; email?: string };
}

export interface ProviderBalance {
  accountType: 'platform' | 'subaccount' | 'platform_custody'; balance: number; providerSyncedAt: string;
  requiresSubaccount?: boolean; storeLiability?: number;
  courierLiability: number; pendingCourierWithdrawals: number; freePlatformBalance: number | null;
  reconciliationStatus: 'ok' | 'deficit'; payments: Array<Record<string, unknown>>;
}

export const STATUS_LABELS: Record<string, string> = {
  pending:    'Aguardando aprovação',
  approved:   'Aprovado — aguardando envio',
  processing: 'PIX em conciliação',
  completed:  'Concluído',
  rejected:   'Rejeitado',
  failed:     'Falha confirmada — estorno solicitado',
};

export const STATUS_COLORS: Record<string, string> = {
  pending:    'bg-warning/10 text-warning border-warning/30',
  approved:   'bg-info/10 text-info border-info/30',
  processing: 'bg-primary/10 text-primary border-primary/30',
  completed:  'bg-success/10 text-success border-success/30',
  rejected:   'bg-destructive/10 text-destructive border-destructive/30',
  failed:     'bg-destructive/10 text-destructive border-destructive/30',
};

class WithdrawalService {

  async requestWithdrawal(data: WithdrawalRequest): Promise<Withdrawal> {
    const { data: result, error } = await supabase.functions.invoke('request-withdrawal', { body: data });
    if (error || result?.error) throw new Error(result?.error || error?.message || 'Não foi possível solicitar o saque.');
    return result.withdrawal as Withdrawal;
  }

  async getMyWithdrawals(): Promise<{ withdrawals: Withdrawal[]; balance: number }> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Não autenticado');

    const [{ data: withdrawals, error: withdrawalError }, { data: wallet, error: walletError }] = await Promise.all([
      supabase.from('withdrawals').select('*').eq('user_id', user.id).order('requested_at', { ascending: false }),
      supabase.from('wallets').select('balance').eq('user_id', user.id).maybeSingle(),
    ]);
    if (withdrawalError) throw withdrawalError;
    if (walletError) throw walletError;
    // Este valor representa apenas a carteira interna. O saldo do provedor
    // aparece separadamente em Minha Carteira, nunca misturado ao saldo interno.
    return { withdrawals: (withdrawals || []) as Withdrawal[], balance: Number(wallet?.balance ?? 0) };
  }

  async getAllWithdrawals(status?: string): Promise<Withdrawal[]> {
    let query = supabase.from('withdrawals')
      .select('*')
      .order('requested_at', { ascending: false });
    if (status && status !== 'all') query = query.eq('status', status);
    const { data, error } = await query;
    if (error) throw error;
    if (!data?.length) return [];

    // Buscar nomes dos usuários separadamente
    const userIds = [...new Set(data.map((w: any) => w.user_id))];
    const { data: users } = await supabase
      .from('users')
      .select('id, name, email')
      .in('id', userIds);

    const userMap = Object.fromEntries((users || []).map(u => [u.id, u]));
    return data.map((w: any) => ({ ...w, user: userMap[w.user_id] })) as Withdrawal[];
  }

  async approveWithdrawal(withdrawalId: string): Promise<void> {
    const { data, error } = await supabase.functions.invoke('manage-withdrawal', {
      body: { withdrawal_id: withdrawalId, action: 'approve' },
    });
    if (error || data?.error) throw new Error(data?.error || error?.message || 'Não foi possível aprovar o saque.');
  }

  async processWithdrawal(withdrawalId: string): Promise<{ success: boolean; transfer_id?: string; error?: string }> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Não autenticado');

    // Verificar status atual antes de processar
    const { data: current } = await supabase
      .from('withdrawals').select('status, user_id, amount').eq('id', withdrawalId).single();

    if (!current) throw new Error('Saque não encontrado');

    // Não reprocessar saques já em andamento ou concluídos
    if (['processing', 'completed'].includes(current.status)) {
      throw new Error(`Saque já está em ${current.status}; consulte a conciliação antes de tentar novamente.`);
    }
    if (current.status === 'pending') throw new Error('Saque exige aprovação administrativa antes do Pix.');
    if (current.status === 'rejected' || current.status === 'failed') {
      throw new Error('Saque foi rejeitado e não pode ser processado');
    }

    // Notificar usuário que está sendo processado
    notifyWithdrawalProcessing(current.user_id, Number(current.amount)).catch(console.error);

    const { data, error } = await supabase.functions.invoke('process-abacatepay-withdrawal', {
      body: { action: 'process', withdrawal_id: withdrawalId },
    });
    if (error) {
      const response = (error as { context?: Response }).context;
      const payload = response ? await response.clone().json().catch(() => null) : null;
      throw new Error(typeof payload?.message === 'string' ? payload.message : typeof payload?.error === 'string' ? payload.error : 'Não foi possível processar o saque. Consulte o status antes de tentar novamente.');
    }
    return data;
  }

  async rejectWithdrawal(withdrawalId: string, reason: string): Promise<void> {
    const { data, error } = await supabase.functions.invoke('manage-withdrawal', {
      body: { withdrawal_id: withdrawalId, action: 'reject', reason },
    });
    if (error || data?.error) throw new Error(data?.error || error?.message || 'Não foi possível rejeitar o saque.');
  }

  async getPlatformAsaasBalance(): Promise<number> {
    const { data, error } = await supabase.functions.invoke('financial-balance', { body: {} });
    if (error) throw error;
    return data?.balance ?? 0;
  }

  async getProviderBalance(): Promise<ProviderBalance> {
    const { data, error } = await supabase.functions.invoke('financial-balance', { body: {} });
    if (error) {
      const response = (error as { context?: Response }).context;
      const payload = response ? await response.clone().json().catch(() => null) : null;
      throw new Error(
        typeof payload?.error === 'string'
          ? payload.error
          : error.message || 'Não foi possível consultar o saldo financeiro.',
      );
    }
    if (data?.error) throw new Error(data.error);
    return data as ProviderBalance;
  }

  async getWithdrawalStats(): Promise<{
    pending: number; pendingAmount: number;
    completedToday: number; completedTodayAmount: number;
  }> {
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    const [{ data: pendingData }, { data: completedData }] = await Promise.all([
      supabase.from('withdrawals').select('amount').in('status', ['pending', 'approved']),
      supabase.from('withdrawals').select('amount').eq('status', 'completed')
        .gte('completed_at', todayStart.toISOString()),
    ]);
    return {
      pending:              (pendingData || []).length,
      pendingAmount:        (pendingData || []).reduce((s, w) => s + Number(w.amount), 0),
      completedToday:       (completedData || []).length,
      completedTodayAmount: (completedData || []).reduce((s, w) => s + Number(w.amount), 0),
    };
  }
}

export default new WithdrawalService();
