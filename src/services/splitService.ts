import { supabase } from '@/integrations/supabase/client';

export interface Transaction {
  id: string;
  order_id: string;
  company_id: string;
  courier_id: string;
  company_amount: number;
  courier_amount: number;
  platform_fee: number;
  total_amount: number;
  status: 'pending' | 'completed' | 'failed' | 'cancelled';
  payment_method?: string;
  created_at: string;
  updated_at: string;
}

class SplitService {
  async getPlatformFeePercent(): Promise<number> {
    try {
      const { data, error } = await supabase
        .from('system_settings')
        .select('value')
        .eq('key', 'platform_fee_percent')
        .maybeSingle();

      if (error || !data) return 10;
      return parseFloat(data.value);
    } catch {
      return 10;
    }
  }

  async updatePlatformFeePercent(percent: number): Promise<void> {
    const { error } = await supabase
      .from('system_settings')
      .upsert({ 
        key: 'platform_fee_percent', 
        value: percent.toString(),
        updated_at: new Date().toISOString()
      });

    if (error) throw error;
  }

  async getTransactionByOrderId(orderId: string): Promise<Transaction | null> {
    const { data, error } = await supabase
      .from('wallet_transactions')
      .select('*')
      .eq('order_id', orderId)
      .maybeSingle();

    if (error) return null;
    return data;
  }

  async getCompanyStats(companyId: string): Promise<{
    total_earnings: number;
    pending_payments: number;
    completed_payments: number;
    transaction_count: number;
  }> {
    // Esta lógica depende de como as transações são salvas. 
    // Por enquanto, retornamos valores zerados para evitar erros de rede.
    return {
      total_earnings: 0,
      pending_payments: 0,
      completed_payments: 0,
      transaction_count: 0,
    };
  }

  async getCourierStats(courierId: string): Promise<{
    total_earnings: number;
    pending_payments: number;
    completed_payments: number;
    transaction_count: number;
  }> {
    return {
      total_earnings: 0,
      pending_payments: 0,
      completed_payments: 0,
      transaction_count: 0,
    };
  }
}

export default new SplitService();