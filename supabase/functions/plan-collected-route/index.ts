import { AuthError, requireRole } from '../_shared/auth.ts';
import { jsonResponse, preflight } from '../_shared/cors.ts';
import { hasFreshGps, parseOrderIds, planRoadRoute, readCoordinates } from './road-plan.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  const fail = (message: string, status = 200) => jsonResponse(req, { success: false, message }, status);
  if (req.method !== 'POST') return fail('Método não permitido.', 405);
  try {
    const { userId, supabase } = await requireRole(req, ['courier']);
    const input = await req.json().catch(() => null);
    const ids = parseOrderIds(input?.order_ids);
    if (!ids) return fail('Selecione até 12 entregas distintas.');

    const { data: courier, error: courierError } = await supabase.from('couriers')
      .select('id,latitude,longitude,location_updated_at').eq('user_id', userId).maybeSingle();
    if (courierError) throw courierError;
    const origin = readCoordinates(courier?.latitude, courier?.longitude);
    if (!courier || !origin) return fail('Atualize sua localização GPS antes de calcular a rota.');
    if (!hasFreshGps(courier.location_updated_at)) return fail('A localização está desatualizada. Atualize o GPS.');

    const [{ data: orders, error: orderError }, { data: deliveries, error: deliveryError }] = await Promise.all([
      supabase.from('orders').select('id,status,delivery_latitude,delivery_longitude').in('id', ids).eq('courier_id', courier.id),
      supabase.from('deliveries').select('order_id,pickup_code_verified').in('order_id', ids).eq('courier_id', courier.id),
    ]);
    if (orderError || deliveryError) throw new Error('route_rows_unavailable');
    if (!orders || orders.length !== ids.length || orders.some(order => order.status !== 'picked_up')) {
      return fail('Há entrega não coletada ou sem coordenadas verificadas.');
    }
    if (!deliveries || deliveries.length !== ids.length || deliveries.some(delivery => !delivery.pickup_code_verified)) {
      return fail('Confirme a coleta de todos os pedidos primeiro.');
    }
    const byId = new Map(orders.map(order => [order.id, order]));
    const locations = [origin];
    for (const id of ids) {
      const order = byId.get(id);
      const point = readCoordinates(order?.delivery_latitude, order?.delivery_longitude);
      if (!point) return fail('Há entrega não coletada ou sem coordenadas verificadas.');
      locations.push(point);
    }

    const base = Deno.env.get('VALHALLA_URL');
    if (!base || !base.startsWith('https://')) return fail('O serviço de otimização de rotas ainda não foi configurado.');
    let body;
    try {
      const response = await fetch(base.replace(/\/$/, '') + '/sources_to_targets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sources: locations, targets: locations, costing: 'motorcycle', units: 'kilometers' }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) {
        console.warn('[plan-collected-route] provider_status', response.status);
        return fail('Serviço de rotas indisponível. Tente novamente.');
      }
      body = await response.json();
    } catch {
      console.warn('[plan-collected-route] provider_unavailable');
      return fail('Serviço de rotas indisponível. Tente novamente.');
    }
    const plan = planRoadRoute(ids, body?.sources_to_targets);
    if (!plan.ok) {
      return fail(plan.reason === 'incomplete_matrix'
        ? 'O serviço de rotas retornou dados incompletos.'
        : 'Não há rota viária que atenda todas as paradas. Revise os endereços.');
    }
    return jsonResponse(req, {
      success: true, route: plan.route, method: 'road_time_shortest_open_path',
      message: 'Rota calculada pelas vias disponíveis. Confira as paradas antes de iniciar.',
    });
  } catch (error) {
    if (error instanceof AuthError && (error.status === 401 || error.status === 403)) return fail('Acesso exclusivo para entregadores autenticados.', error.status);
    console.error('[plan-collected-route] internal_failure');
    return fail('Falha ao calcular rota. Confira a conexão e tente novamente.');
  }
});
