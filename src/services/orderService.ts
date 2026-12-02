import { supabase } from '@/integrations/supabase/client';
import { Order, OrderItem } from '@/lib/types';
import { cityScopeLabel, getCompanyScope, isSameCity } from '@/lib/geo';
import { isCompanyCurrentlyOpen, nextCompanyOpeningAt } from '@/lib/businessHours';
import { previousStatusesFor } from '@/lib/order-state-machine';

export interface CreateOrderRequest {
  companyId: string;
  items: Array<{
    productId: string;
    quantity: number;
    price: number;
    variationId?: string;
    addons?: any[];
    notes?: string;
  }>;
  deliveryAddress: string;
  deliveryFee: number;
  couponId?: string;
  notes?: string;
}

export interface OrderFilters {
  status?: string;
  companyId?: string;
  clientId?: string;
  courierId?: string;
}

export interface CreateOrderData {
  companyId: string;
  items: Array<{
    productId: string;
    quantity: number;
    price: number;
    variationId?: string;
    addons?: any[];
    notes?: string;
  }>;
  deliveryAddress: string;
  deliveryLocation?: { latitude: number; longitude: number } | null;
  deliveryAddressParts?: {street:string;number:string;complement?:string;neighborhood:string;postalCode:string;city:string;state:string};
  deliveryFee: number;
  couponId?: string;
  notes?: string;
  paymentMethod?: 'pix' | 'card' | 'boleto' | 'card_on_delivery' | 'cash_on_delivery';
  fulfillmentType?: 'delivery' | 'pickup' | 'service';
  scheduledStartAt?: string;
  scheduledEndAt?: string;
  advanceConsent?: boolean;
}

// Nunca usar `orders.*`: pickup_code e delivery_code sao deliberadamente
// inacessiveis pelo Data API. Pedir todas as colunas faz o PostgREST rejeitar
// a requisicao inteira com 403, inclusive logo depois de um INSERT valido.
const ORDER_SAFE_COLUMNS = `
  id, client_id, company_id, courier_id, status, total_price, delivery_fee,
  delivery_address, delivery_city, delivery_state, notes, payment_method,
  payment_status, coupon_id, discount_amount, cancellation_reason,
  cancelled_by, cancelled_at, fulfillment_type, service_completed_at,
  scheduled_start_at, scheduled_end_at, service_timezone, created_at, updated_at
`;

class OrderService {
  async create(data: CreateOrderData): Promise<Order> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Usuário não autenticado');

    const { data: clientScope } = await supabase
      .from('users')
      .select('city, state')
      .eq('id', user.id)
      .maybeSingle();

    const { data: companyScope } = await supabase
      .from('public_companies')
      .select('city, state, status, is_open, opening_time, closing_time, days_open,weekly_hours, accept_orders_outside_hours')
      .eq('id', data.companyId)
      .maybeSingle();

    const isService = data.fulfillmentType === 'service';
    const isPickup = data.fulfillmentType === 'pickup';

    if (!isPickup && !isSameCity(clientScope, companyScope)) {
      throw new Error(`Compra bloqueada: sua cidade (${cityScopeLabel(clientScope)}) nao corresponde a cidade da loja (${cityScopeLabel(companyScope)}).`);
    }

    const closedNow = !isCompanyCurrentlyOpen(companyScope);
    const advance = !isService && closedNow && companyScope?.status === 'aprovado' && companyScope?.accept_orders_outside_hours === true;
    if (closedNow && !isService && !advance) throw new Error('A loja está fechada e não aceita pedidos antecipados.');
    if (isService && (companyScope?.status !== 'aprovado' || !companyScope?.is_open)) throw new Error('Loja indisponível para agendamento.');
    if (advance && !data.advanceConsent) throw new Error('Confirme que o pedido será atendido apenas após a próxima abertura.');
    const expectedOpenAt = advance ? nextCompanyOpeningAt(companyScope) : null;
    if (advance && !expectedOpenAt) throw new Error('Não foi possível determinar a próxima abertura. Consulte a loja.');

    // Calcular total
    const subtotal = data.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const deliveryFee = isService || isPickup ? 0 : data.deliveryFee;
    const total = subtotal + deliveryFee;

    if (!['pix','card'].includes(String(data.paymentMethod || 'pix'))) throw new Error('Apenas PIX e cartão online são aceitos.');

    // Criar pedido
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .insert({
        client_id: user.id,
        company_id: data.companyId,
        status: 'pending',
        total_price: total,
        delivery_fee: deliveryFee,
        fulfillment_type: isService ? 'service' : isPickup ? 'pickup' : 'delivery',
        delivery_address: data.deliveryAddress,
        delivery_street: isService || isPickup ? null : data.deliveryAddressParts?.street ?? null,
        delivery_number: isService || isPickup ? null : data.deliveryAddressParts?.number ?? null,
        delivery_complement: isService || isPickup ? null : data.deliveryAddressParts?.complement ?? null,
        delivery_neighborhood: isService || isPickup ? null : data.deliveryAddressParts?.neighborhood ?? null,
        delivery_postal_code: isService || isPickup ? null : data.deliveryAddressParts?.postalCode ?? null,
        delivery_geocode_source: isService || isPickup || !data.deliveryLocation ? null : 'delivery_quote',
        delivery_geocode_verified_at: isService || isPickup || !data.deliveryLocation ? null : new Date().toISOString(),
        delivery_latitude: isService || isPickup ? null : data.deliveryLocation?.latitude ?? null,
        delivery_longitude: isService || isPickup ? null : data.deliveryLocation?.longitude ?? null,
        delivery_city: clientScope?.city,
        delivery_state: clientScope?.state,
        notes: data.notes,
        payment_method: data.paymentMethod || 'pix',
        is_advance_order: advance,
        expected_store_open_at: expectedOpenAt,
        advance_consent_at: advance ? new Date().toISOString() : null,
        advance_consent_version: advance ? '2026-11-prepaid-opening-v1' : null,
        advance_consent_context: advance ? { source: 'checkout', notice: 'paid_order_requires_store_confirmation_after_next_opening' } : null
        ,scheduled_start_at: isService ? data.scheduledStartAt : null
        ,scheduled_end_at: isService ? data.scheduledEndAt : null
        ,service_timezone: 'America/Sao_Paulo'
      })
      .select(ORDER_SAFE_COLUMNS)
      .single();

    if (orderError) {
      if (orderError.code === '23P01') throw new Error('Este horário acabou de ser reservado. Escolha outro horário disponível.');
      throw orderError;
    }

    // Criar itens do pedido
    const orderItems = data.items.map(item => ({
      order_id: order.id,
      product_id: item.productId,
      quantity: item.quantity,
      price: item.price,
      variation_id: item.variationId || null,
      addons: item.addons || []
      ,notes: item.notes?.trim() || null
    }));

    const { error: itemsError } = await supabase
      .from('order_items')
      .insert(orderItems);

    if (itemsError) {
      // O pedido foi criado, mas o lote de itens falhou integralmente na transação
      // do Postgres (ex.: último tamanho vendido ao mesmo tempo). Não emitir cobrança.
      // Tentar cancelar o pedido ainda não pago para evitar registros órfãos.
      const { error: cleanupError } = await supabase.from('orders').update({status:'cancelled'})
        .eq('id',order.id).eq('status','pending').eq('payment_status','pending');
      if (cleanupError) console.warn('Falha ao cancelar pedido sem itens:',cleanupError.message);
      throw new Error(itemsError.message || 'Estoque insuficiente no tamanho selecionado. Atualize a loja e tente novamente.');
    }

    return this.mapOrder({
      ...order,
      items: data.items.map(item => ({
        order_id: order.id,
        product_id: item.productId,
        quantity: item.quantity,
        price: item.price,
        variation_id: item.variationId || null,
        addons: item.addons || []
        ,notes: item.notes?.trim() || null
      }))
    });
  }

  async getAll(filters?: { companyId?: string; courierId?: string; status?: string; page?: number; pageSize?: number }): Promise<Order[]> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user && !filters?.companyId && !filters?.courierId) {
      throw new Error('Usuário não autenticado');
    }

    let query = supabase
      .from('orders')
      .select(`
        ${ORDER_SAFE_COLUMNS},
        company:order_companies(name, logo_url),
        items:order_items(*, product:products(name, image))
      `);

    if (filters?.companyId) {
      query = query.eq('company_id', filters.companyId);
    } else if (filters?.courierId) {
      query = query.eq('courier_id', filters.courierId);
    } else if (user) {
      query = query.eq('client_id', user.id);
    }

    if (filters?.status) {
      query = query.eq('status', filters.status);
    }

    const page = Math.max(0, Math.trunc(filters?.page ?? 0));
    const pageSize = Math.min(100, Math.max(1, Math.trunc(filters?.pageSize ?? 50)));
    const from = page * pageSize;
    const { data, error } = await query
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);

    if (error) throw error;
    return (data || []).map((order) => this.mapOrder(order));
  }

  async getById(id: string): Promise<Order | null> {
    // Validar ID antes de fazer a requisição
    if (!id || id === ':id' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      console.error('ID inválido:', id);
      return null;
    }

    const { data, error } = await supabase
      .from('orders')
      .select(`
        ${ORDER_SAFE_COLUMNS},
        company:order_companies(name, address, logo_url, phone),
        client:users!orders_client_id_fkey(name, phone),
        items:order_items(*, product:products(name, image, description))
      `)
      .eq('id', id)
      .single();

    if (error) {
      if (error.code === 'PGRST116') return null;
      throw error;
    }
    
    return this.mapOrder(data);
  }

  async cancel(orderId: string, reason: string): Promise<Order> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Usuário não autenticado');

    const { data, error } = await supabase
      .from('orders')
      .update({
        status: 'cancelled',
        cancellation_reason: reason,
        cancelled_by: user.id,
        cancelled_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq('id', orderId)
      // Nao cancelar um pedido ja entregue ou ja cancelado.
      .in('status', previousStatusesFor('cancelled'))
      .select(ORDER_SAFE_COLUMNS)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('Este pedido nao pode mais ser cancelado.');
    return this.mapOrder(data);
  }

  // Métodos para empresa
  async getCompanyOrders(companyId: string, page = 0, pageSize = 100): Promise<{
    new: Order[];
    preparing: Order[];
    ready: Order[];
    history: Order[];
  }> {
    const safePage = Math.max(0, Math.trunc(page));
    const safePageSize = Math.min(100, Math.max(1, Math.trunc(pageSize)));
    const from = safePage * safePageSize;
    const { data, error } = await supabase
      .from('orders')
      .select(`
        ${ORDER_SAFE_COLUMNS},
        client:users!orders_client_id_fkey(name, phone),
        items:order_items(*, product:products(name))
      `)
      .eq('company_id', companyId)
      .order('created_at', { ascending: false })
      .range(from, from + safePageSize - 1);

    if (error) throw error;

    const orders = (data || []).map((order) => this.mapOrder(order));

    return {
      new: orders.filter(o => o.status === 'paid'),
      preparing: orders.filter(o => ['accepted_by_store', 'preparing'].includes(o.status)),
      ready: orders.filter(o => ['ready', 'waiting_courier'].includes(o.status)),
      history: orders.filter(o => ['delivered', 'cancelled'].includes(o.status))
    };
  }

  async acceptOrder(orderId: string): Promise<Order> {
    // O `.in('status', ...)` e o guard da maquina de estados: o UPDATE so
    // atinge o pedido se ele estiver num estado do qual a transicao e
    // valida. Sem isso a loja conseguia "aceitar" um pedido ja entregue.
    const { data, error } = await supabase
      .from('orders')
      .update({
        status: 'accepted_by_store',
        updated_at: new Date().toISOString()
      })
      .eq('id', orderId)
      .in('status', previousStatusesFor('accepted_by_store'))
      .select(ORDER_SAFE_COLUMNS)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('Pedido nao pode ser aceito no estado atual (verifique se o pagamento foi confirmado).');
    return this.mapOrder(data);
  }

  async startPreparing(orderId: string): Promise<Order> {
    const { data, error } = await supabase
      .from('orders')
      .update({
        status: 'preparing',
        updated_at: new Date().toISOString()
      })
      .eq('id', orderId)
      .in('status', previousStatusesFor('preparing'))
      .select(ORDER_SAFE_COLUMNS)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('O pedido precisa estar aceito para entrar em preparo.');
    return this.mapOrder(data);
  }

  async markReadyForPickup(orderId: string): Promise<Order> {
    const { data: current } = await supabase.from('orders')
      .select('fulfillment_type').eq('id', orderId).maybeSingle();
    const isService = current?.fulfillment_type === 'service';
    const isPickup = current?.fulfillment_type === 'pickup';
    const nextStatus = isService ? 'delivered' : isPickup ? 'ready' : 'waiting_courier';
    const { data, error } = await supabase
      .from('orders')
      .update({
        status: nextStatus,
        service_completed_at: isService ? new Date().toISOString() : null,
        updated_at: new Date().toISOString()
      })
      .eq('id', orderId)
      .in('status', isService ? ['preparing'] : isPickup ? previousStatusesFor('ready') : previousStatusesFor('waiting_courier'))
      .select(ORDER_SAFE_COLUMNS)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('O pedido precisa estar em preparo para ser marcado como pronto.');
    return this.mapOrder(data);
  }

  // Métodos para entregador
  async getAvailableForDelivery(): Promise<Order[]> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Usuario nao autenticado');

    const { data: courierScope } = await supabase
      .from('couriers')
      .select('city, state')
      .eq('user_id', user.id)
      .maybeSingle();

    const { data, error } = await supabase.from('courier_order_offers').select('*').order('created_at', { ascending: true }).limit(100);

    if (error) throw error;
    return (data || [])
      .filter((order: any) => isSameCity(courierScope, {
        city: order.delivery_city || getCompanyScope(order.company).city,
        state: order.delivery_state || getCompanyScope(order.company).state,
      }))
      .map((order) => this.mapOrder(order));
  }

  async acceptDelivery(orderId: string): Promise<Order> {
    // O banco valida o perfil, trava o pedido e cria a entrega na mesma transação.
    // Um UPDATE direto do navegador não satisfaz a RLS de pedidos sem entregador.
    const { error } = await supabase.rpc('claim_delivery', { p_order_id: orderId });
    if (error) throw new Error(error.message || 'Entrega não disponível ou já aceita por outro entregador');
    const { data, error: fetchError } = await supabase.from('orders')
      .select(ORDER_SAFE_COLUMNS).eq('id', orderId).single();
    if (fetchError || !data) throw new Error('Entrega aceita, mas não foi possível atualizar a tela. Recarregue.');
    return this.mapOrder(data);
  }

  /**
   * Codigo de entrega — visivel apenas para o CLIENTE do pedido, que o
   * apresenta ao entregador no recebimento.
   */
  async getDeliveryCodeForClient(orderId: string): Promise<string | null> {
    const { data, error } = await supabase.rpc('get_order_code', {
      p_order_id: orderId, p_kind: 'delivery',
    });
    if (error) {
      console.error('[orderService.getDeliveryCodeForClient]', error);
      return null;
    }
    return (data as string) ?? null;
  }

  /**
   * Codigo de coleta — visivel apenas para o ENTREGADOR, que o apresenta
   * ao estabelecimento na retirada.
   */
  async getPickupCodeForCourier(orderId: string): Promise<string | null> {
    const { data, error } = await supabase.rpc('get_order_code', {
      p_order_id: orderId, p_kind: 'pickup',
    });
    if (error) {
      console.error('[orderService.getPickupCodeForCourier]', error);
      return null;
    }
    return (data as string) ?? null;
  }

  /** @deprecated Ninguem tem direito de ver os dois codigos ao mesmo tempo. */
  async getDeliveryCodes(orderId: string): Promise<{ pickupCode: string; deliveryCode: string } | null> {
    const [pickupCode, deliveryCode] = await Promise.all([
      this.getPickupCodeForCourier(orderId).catch(() => null),
      this.getDeliveryCodeForClient(orderId).catch(() => null),
    ]);
    if (!pickupCode && !deliveryCode) return null;
    return { pickupCode: pickupCode ?? '', deliveryCode: deliveryCode ?? '' };
  }

  /**
   * Verificacao dos codigos antifraude.
   *
   * A versao anterior fazia SELECT do codigo e comparava no navegador — ou
   * seja, o entregador conseguia ler o codigo de entrega do cliente e
   * concluir a entrega sem apresenta-lo. Agora o codigo nunca sai do banco:
   * a funcao SECURITY DEFINER `verify_order_code` recebe o valor digitado e
   * devolve apenas true/false, checando tambem quem tem direito de validar
   * cada codigo.
   */
  async verifyPickupCode(orderId: string, code: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('verify_order_code', {
      p_order_id: orderId, p_code: code.trim(), p_kind: 'pickup',
    });
    if (error) {
      console.error('[orderService.verifyPickupCode]', error);
      return false;
    }
    return data === true;
  }

  async verifyDeliveryCode(orderId: string, code: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('verify_order_code', {
      p_order_id: orderId, p_code: code.trim(), p_kind: 'delivery',
    });
    if (error) {
      console.error('[orderService.verifyDeliveryCode]', error);
      return false;
    }
    return data === true;
  }

  async startDelivery(orderId: string, pickupCode: string): Promise<Order> {
    // A confirmação é feita pela loja. Nunca ler o código nem alterar a
    // entrega diretamente no navegador: o RPC valida tudo numa transação.
    const { data: confirmed, error } = await supabase.rpc('confirm_pickup', {
      p_order_id: orderId, p_code: pickupCode.trim(),
    });
    if (error) throw new Error(error.message || 'Não foi possível confirmar a coleta.');
    if (confirmed !== true) throw new Error('Código de coleta incorreto ou já utilizado.');
    const { data, error: fetchError } = await supabase.from('orders')
      .select(ORDER_SAFE_COLUMNS).eq('id', orderId).single();
    if (fetchError || !data) throw new Error('Coleta confirmada, mas não foi possível atualizar a tela.');
    return this.mapOrder(data);
  }

  async completeDelivery(orderId: string, deliveryCode: string): Promise<Order> {
    const { data: confirmed, error } = await supabase.rpc('confirm_delivery', {
      p_order_id: orderId, p_code: deliveryCode.trim(),
    });
    if (error) throw new Error(error.message || 'Não foi possível concluir a entrega.');
    if (confirmed !== true) throw new Error('Código de entrega incorreto. Peça ao cliente para confirmar.');
    const { data, error: fetchError } = await supabase.from('orders')
      .select(ORDER_SAFE_COLUMNS).eq('id', orderId).single();
    if (fetchError || !data) throw new Error('Entrega concluída, mas não foi possível atualizar a tela.');
    return this.mapOrder(data);
  }

  private mapOrder(data: any): Order {
    return {
      id: data.id,
      clientId: data.client_id,
      companyId: data.company_id,
      courierId: data.courier_id,
      fulfillmentType: data.fulfillment_type || 'delivery',
      serviceCompletedAt: data.service_completed_at,
      scheduledStartAt: data.scheduled_start_at,
      scheduledEndAt: data.scheduled_end_at,
      status: data.status,
      payment_status: data.payment_status,
      totalPrice: Number(data.total_price),
      deliveryFee: Number(data.delivery_fee),
      deliveryAddress: data.delivery_address,
      notes: data.notes,
      cancellationReason: data.cancellation_reason,
      cancelledBy: data.cancelled_by,
      cancelledAt: data.cancelled_at,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
      items: (data.items || []).map((item: any) => ({
        id: item.id,
        orderId: item.order_id,
        productId: item.product_id,
        product: item.product,
        quantity: item.quantity,
        price: Number(item.price),
        variationId: item.variation_id,
        addons: item.addons
        ,notes: item.notes
      })),
      company: data.company,
      client: data.client,
      courier: data.courier
    };
  }
}

const orderServiceInstance = new OrderService();
export default orderServiceInstance;
export const orderService = orderServiceInstance;
