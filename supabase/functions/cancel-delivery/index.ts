import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon/2) * Math.sin(dLon/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  console.log("[cancel-delivery] Processando cancelamento de entrega");

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const token = authHeader.replace('Bearer ', '');
    
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Token inválido' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const { orderId, reason } = await req.json();

    if (!orderId) {
      return new Response(JSON.stringify({ error: 'orderId é obrigatório' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // 1. Buscar perfil do entregador
    const { data: courier, error: courierError } = await supabase
      .from('couriers')
      .select('*')
      .eq('user_id', user.id)
      .single();

    if (courierError || !courier) {
      return new Response(JSON.stringify({ error: 'Perfil de entregador não encontrado' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // 2. Buscar o pedido
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select(`
        *,
        company:companies(name, latitude, longitude, owner_id)
      `)
      .eq('id', orderId)
      .single();

    if (orderError || !order) {
      return new Response(JSON.stringify({ error: 'Pedido não encontrado' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    console.log("[cancel-delivery] Pedido:", order.id, "Status atual:", order.status);

    // `orders.courier_id` guarda couriers.id (nao users.id).
    if (order.courier_id !== courier.id) {
      return new Response(JSON.stringify({ error: 'Este pedido não pertence a você' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // Verificar se já foi picked up (retirado do estabelecimento)
    // Se já foi pego, não pode cancelar - precisa completar ou reportar problema
    const { data: delivery } = await supabase
      .from('deliveries')
      .select('*')
      .eq('order_id', orderId)
      .maybeSingle();

    if (delivery?.pickup_time) {
      return new Response(JSON.stringify({ 
        error: 'Não é possível cancelar após retirar o pedido. Complete a entrega ou reporte um problema.',
        alreadyPickedUp: true
      }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // 3. Atualizar pedido - remover entregador e voltar para waiting_courier
    const { data: updatedOrder, error: updateError } = await supabase
      .from('orders')
      .update({
        courier_id: null,
        status: 'waiting_courier',
        pickup_code: null,
        delivery_code: null,
        updated_at: new Date().toISOString()
      })
      .eq('id', orderId)
      .select()
      .single();

    if (updateError) {
      console.error("[cancel-delivery] Erro ao atualizar pedido:", updateError);
      return new Response(JSON.stringify({ error: 'Erro ao cancelar entrega' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // 4. Atualizar registro de entrega
    await supabase
      .from('deliveries')
      .update({
        status: 'cancelled',
        cancelled_at: new Date().toISOString(),
        cancellation_reason: reason || 'Cancelado pelo entregador antes da retirada',
        cancelled_by: user.id
      })
      .eq('order_id', orderId);

    // 5. Atualizar status do entregador para online
    await supabase
      .from('couriers')
      .update({ availability_status: 'online', is_online: true })
      .eq('id', courier.id);

    // 6. Notificar o CLIENTE
    await supabase.from('notifications').insert({
      user_id: order.client_id,
      title: '⚠️ Entrega cancelada',
      message: `O entregador cancelou a entrega. Um novo entregador será atribuído em breve.`,
      type: 'delivery_cancelled',
      data: { orderId: order.id }
    });

    // 7. Notificar a empresa
    if (order.company?.owner_id) {
      await supabase.from('notifications').insert({
        user_id: order.company.owner_id,
        title: '🚴 Entregador cancelou',
        message: `O pedido #${order.id.slice(0, 8)} está novamente disponível para entrega`,
        type: 'delivery_cancelled',
        data: { orderId: order.id }
      });
    }

    // 8. Buscar novos entregadores próximos e notificar
    const companyLat = order.company?.latitude || -23.5505;
    const companyLon = order.company?.longitude || -46.6333;

    const { data: couriers, error: couriersError } = await supabase
      .from('couriers')
      .select(`
        *,
        user:users(name, phone)
      `)
      .eq('approval_status', 'aprovado')
      .eq('availability_status', 'online')
      .eq('is_online', true)
      .neq('id', courier.id); // Excluir o entregador que cancelou

    if (couriersError) {
      console.error("[cancel-delivery] Erro ao buscar entregadores:", couriersError);
    }

    const nearbyCouriers = (couriers || [])
      .filter(c => {
        if (!c.latitude || !c.longitude) return false;
        const distance = calculateDistance(
          companyLat, companyLon,
          c.latitude, c.longitude
        );
        return distance <= 5;
      })
      .sort((a, b) => (b.rating || 0) - (a.rating || 0));

    console.log("[cancel-delivery] Novos entregadores próximos:", nearbyCouriers.length);

    // 9. Notificar novos entregadores
    if (nearbyCouriers.length > 0) {
      const notificationPromises = nearbyCouriers.map(c =>
        supabase.from('notifications').insert({
          user_id: c.user_id,
          title: '🚴 Nova oportunidade de entrega!',
          message: `Entrega de ${order.company?.name || 'loja'} disponível - Ganhe R$ ${order.delivery_fee?.toFixed(2) || '0,00'}`,
          type: 'new_delivery',
          data: { 
            orderId: order.id,
            deliveryFee: order.delivery_fee,
            companyName: order.company?.name,
            redelivery: true
          }
        })
      );

      await Promise.all(notificationPromises);
    }

    // 10. Atualizar contador de ofertas
    await supabase
      .from('deliveries')
      .insert({
        order_id: orderId,
        courier_id: null,
        status: 'available',
        offer_count: (delivery?.offer_count || 0) + 1,
        last_offer_at: new Date().toISOString()
      });

    console.log("[cancel-delivery] Entrega cancelada e redistribuída!");

    return new Response(JSON.stringify({
      success: true,
      order: updatedOrder,
      newCouriersNotified: nearbyCouriers.length,
      message: 'Entrega cancelada. O pedido está disponível para outros entregadores.'
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });

  } catch (error) {
    console.error("[cancel-delivery] Erro:", error);
    return new Response(JSON.stringify({ error: 'Erro interno' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});