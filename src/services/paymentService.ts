import { supabase } from '@/integrations/supabase/client';

export interface Payment {
  id: string;
  order_id: string;
  client_id: string;
  gateway: string;
  gateway_payment_id: string;
  amount: number;
  status: string;
  payment_method: string;
  created_at: string;
  updated_at?: string;
  pixQrCode?: string;
  pixQrCodeImage?: string;
  pixExpirationDate?: string;
  creditCardToken?: string;
  cardSaveUnavailable?: boolean;
}

export interface CreatePaymentRequest {
  orderId: string;
  paymentMethod: 'PIX' | 'CREDIT_CARD';
  installments?: number;
  cpf?: string;
  cardToken?: string;
  customer?: {name:string;email:string;taxId:string;cellphone:string};
  savedCardId?: string;
  saveCard?: boolean;
  creditCard?: { holderName: string; number: string; expiryMonth: string; expiryYear: string; ccv: string };
  creditCardHolderInfo?: {
    name: string; email: string; cpfCnpj: string; postalCode: string;
    addressNumber: string; addressComplement?: string; phone: string;
  };
}

const PAYMENT_COLUMNS = 'id,order_id,client_id,gateway,gateway_payment_id,amount,status,payment_method,created_at,updated_at,pix_qr_code,pix_qr_code_image,pix_expiration_date';

class PaymentService {
  async createPayment(request: CreatePaymentRequest): Promise<Payment> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Faça login para pagar o pedido.');

    // Apenas o processador novo. Número de cartão e CVV nunca são enviados ao nosso backend.
    const { data, error } = await supabase.functions.invoke('create-abacatepay-payment', {
      body: {
        action: 'create', orderId: request.orderId,
        paymentMethod: request.paymentMethod,
        installments: request.installments ?? 1,
        cardToken: request.cardToken,
        customer: request.customer,
      },
    });
    if (error || !data?.success || !data?.payment) {
      let message = data?.error || error?.message || 'Pagamento indisponível. Tente novamente.';
      if (error?.context instanceof Response) {
        const body = await error.context.json().catch(() => null);
        message = body?.error || message;
      }
      throw new Error(message);
    }
    return {...this.mapPayment(data.payment),cardSaveUnavailable:data.cardSaveUnavailable === true};
  }

  async quote(orderId: string, method: 'PIX'|'CREDIT_CARD', installments = 1): Promise<{base_cents:number;fee_cents:number;total_cents:number;installments:number}> {
    const {data,error}=await supabase.rpc('ce_quote_payment_fee',{p_order_id:orderId,p_method:method,p_installments:installments});
    if(error || !data?.success) throw new Error(data?.message || error?.message || 'Não foi possível calcular a taxa do pagamento.');
    return {base_cents:Number(data.base_cents),fee_cents:Number(data.fee_cents),total_cents:Number(data.total_cents),installments:Number(data.installments)};
  }

  async getByOrderId(orderId: string): Promise<Payment | null> {
    const { data, error } = await supabase.from('payments').select(PAYMENT_COLUMNS).eq('order_id', orderId).maybeSingle();
    if (error) throw error;
    return data ? this.mapPayment(data) : null;
  }

  async getById(paymentId: string): Promise<Payment> {
    const { data, error } = await supabase.from('payments').select(PAYMENT_COLUMNS).eq('id', paymentId).single();
    if (error || !data) throw new Error('Pagamento não encontrado.');
    return this.mapPayment(data);
  }

  async checkPaymentStatus(paymentId: string): Promise<Payment> {
    const { data: local, error } = await supabase.from('payments').select(PAYMENT_COLUMNS).eq('id', paymentId).single();
    if (error || !local) throw new Error('Pagamento não encontrado.');
    if (!local.gateway_payment_id || local.status==='confirmed' || local.status==='refunded' || local.status==='chargeback') return this.mapPayment(local);

    // A conferência acontece no servidor: o navegador nunca pode marcar um pedido como pago.
    const { data, error: reconcileError } = await supabase.functions.invoke(local.gateway === 'abacatepay' ? 'reconcile-abacatepay-payment' : 'reconcile-payment', {
      body: { orderId: local.order_id },
    });
    if (reconcileError || data?.error) {
      // Um webhook pode confirmar o pagamento enquanto a consulta retorna erro.
      const {data:confirmed}=await supabase.from('payments').select(PAYMENT_COLUMNS).eq('id',paymentId).maybeSingle();
      if(confirmed?.status==='confirmed')return this.mapPayment(confirmed);
      throw new Error(data?.error || reconcileError?.message || 'Falha ao conferir pagamento. Nova tentativa automática em 10 segundos.');
    }
    const { data: refreshed, error: refreshError } = await supabase.from('payments')
      .select(PAYMENT_COLUMNS).eq('id', paymentId).single();
    if (refreshError || !refreshed) throw new Error('Falha ao atualizar pagamento.');
    return { ...this.mapPayment(refreshed), status: data?.status === 'confirmed' ? 'confirmed' : refreshed.status };
  }

  mapPayment(data: Record<string, any>): Payment {
    return {
      id: data.id,
      order_id: data.order_id,
      client_id: data.client_id,
      gateway: data.gateway || 'abacatepay',
      gateway_payment_id: data.gateway_payment_id,
      amount: Number(data.amount),
      status: data.status,
      payment_method: data.payment_method,
      created_at: data.created_at,
      updated_at: data.updated_at,
      pixQrCode: data.pix_qr_code ?? data.pixQrCode,
      pixQrCodeImage: data.pix_qr_code_image ?? data.pixQrCodeImage,
      pixExpirationDate: data.pix_expiration_date ?? data.pixExpirationDate,
    };
  }
}

export default new PaymentService();
