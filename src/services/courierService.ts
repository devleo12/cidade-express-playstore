import { supabase } from '@/integrations/supabase/client';
import { getPrecisePosition } from '@/lib/precise-geolocation';
import type { CourierAvailabilityStatus } from '@/lib/courier-status';
import { Courier } from '@/lib/types';

class CourierService {
  async getProfile(): Promise<Courier | null> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;

    const { data, error } = await supabase
      .from('couriers')
      .select('*')
      .eq('user_id', user.id)
      .single();

    if (error) return null;
    return data;
  }

  async getCourierProfile(): Promise<Courier | null> {
    return this.getProfile();
  }

  async getAvailable(): Promise<any[]> {
    const { data, error } = await supabase.from('courier_order_offers').select('*').order('created_at', { ascending: true }).limit(100);
    if (error) throw error;
    return data || [];
  }

  /**
   * Disponibilidade do entregador (offline | online | busy).
   *
   * Escreve em `availability_status`. A coluna antiga `status` misturava
   * disponibilidade com aprovacao: ficar online apagava o registro de que
   * o entregador havia sido aprovado. O gatilho no banco impede que um
   * entregador nao aprovado se coloque online.
   */
  async setAvailability(status: CourierAvailabilityStatus): Promise<void> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('User not authenticated');

    const { error } = await supabase
      .from('couriers')
      .update({ availability_status: status, is_online: status !== 'offline' })
      .eq('user_id', user.id);

    if (error) throw error;
  }

  /** @deprecated Use setAvailability. */
  async setStatus(status: string): Promise<void> {
    return this.setAvailability(status as CourierAvailabilityStatus);
  }

  /** @deprecated Use setAvailability. */
  async updateStatus(_courierId: string, status: string): Promise<void> {
    return this.setAvailability(status as CourierAvailabilityStatus);
  }

  async updateLocation(latitude: number, longitude: number): Promise<void> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('User not authenticated');

    const { error } = await supabase
      .from('couriers')
      .update({ latitude, longitude, location_updated_at: new Date().toISOString() })
      .eq('user_id', user.id);

    if (error) throw error;
  }

  async ensureFreshLocation(): Promise<void> {
    if (!navigator.geolocation) throw new Error('Ative a localização neste dispositivo.');
    let position;
    try {
      position = await getPrecisePosition(40, 20000);
    } catch {
      throw new Error('Autorize a localização precisa e tente novamente.');
    }
    if (position.accuracy > 120) throw new Error('O GPS está impreciso. Tente novamente em uma área aberta.');
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Entre novamente para ativar a localização.');
    const { error } = await supabase.from('couriers').update({
      latitude: position.latitude, longitude: position.longitude,
      location_accuracy_m: position.accuracy, location_updated_at: new Date().toISOString(),
    }).eq('user_id', user.id);
    if (error) throw new Error('Não foi possível registrar sua localização. Verifique a conexão.');
  }

  async getAvailableOrders(): Promise<any[]> {
    return this.getAvailable();
  }

  async acceptDelivery(orderId: string): Promise<void> {
    const { error } = await supabase.rpc('claim_delivery', { p_order_id: orderId });
    if (error) throw new Error(error.message || 'Entrega não disponível ou já aceita.');
  }

  async acceptOrder(orderId: string, courierId?: string): Promise<void> {
    // Legacy method - now uses authenticated user
    return this.acceptDelivery(orderId);
  }

  async completeDelivery(orderId: string, deliveryCode: string): Promise<void> {
    if (!/^(?:\d{4}|\d{6})$/.test(deliveryCode.trim())) throw new Error('Informe o código do cliente.');
    const { data, error } = await supabase.rpc('confirm_delivery', {
      p_order_id: orderId, p_code: deliveryCode.trim(),
    });
    if (error) throw new Error(error.message || 'Não foi possível concluir a entrega.');
    if (data !== true) throw new Error('Código de entrega incorreto ou já utilizado.');
  }

  /** couriers.id do usuario autenticado (orders.courier_id referencia couriers.id). */
  private async currentCourierId(): Promise<string | null> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data } = await supabase
      .from('couriers').select('id').eq('user_id', user.id).maybeSingle();
    return data?.id ?? null;
  }

  async getMyDeliveries(): Promise<any[]> {
    const courierId = await this.currentCourierId();
    if (!courierId) return [];

    const { data, error } = await supabase
      .from('orders')
      .select('id, client_id, company_id, courier_id, status, total_price, delivery_fee, delivery_address, created_at')
      .eq('courier_id', courierId);

    if (error) throw error;
    return data || [];
  }

  async getTodayEarnings(): Promise<number> {
    const courierId = await this.currentCourierId();
    if (!courierId) return 0;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const { data, error } = await supabase
      .from('orders')
      .select('delivery_fee')
      .eq('courier_id', courierId)
      .eq('status', 'delivered')
      .gte('created_at', today.toISOString());

    if (error) return 0;
    return data?.reduce((sum, order) => sum + (order.delivery_fee || 0), 0) || 0;
  }

  async getDashboardMetrics(): Promise<{ totalDeliveries: number; todayEarnings: number; rating: number }> {
    const courierId = await this.currentCourierId();
    if (!courierId) return { totalDeliveries: 0, todayEarnings: 0, rating: 0 };
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const [{ count }, { data: completedToday }, { data: reviews }] = await Promise.all([
      supabase.from('orders').select('id', { count: 'exact', head: true }).eq('courier_id', courierId).eq('status', 'delivered'),
      supabase.from('orders').select('delivery_fee').eq('courier_id', courierId).eq('status', 'delivered').gte('updated_at', start.toISOString()),
      supabase.from('reviews').select('courier_rating').eq('courier_id', courierId).not('courier_rating', 'is', null),
    ]);
    const todayEarnings = (completedToday || []).reduce((sum, row) => sum + Number(row.delivery_fee || 0), 0);
    const ratings = (reviews || []).map(row => Number(row.courier_rating || 0)).filter(Boolean);
    return { totalDeliveries: count || 0, todayEarnings, rating: ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : 0 };
  }
}

export const courierService = new CourierService();
