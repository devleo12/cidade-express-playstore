import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
// CORS local de proposito: o deploy isolado pelo Dashboard do Supabase envia apenas
// esta funcao e nao inclui ../_shared. Manter este helper no proprio index.ts evita
// falha de bundle sem abrir CORS indiscriminadamente em producao.
const PRODUCTION_ORIGINS = ['https://www.cidadeexpress.com.br'];
const BASE_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, asaas-access-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
};
function normalizeOrigin(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, '').replace(/\/$/, '');
}
function corsHeadersFor(req: Request): Record<string, string> {
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',').map(normalizeOrigin).filter(Boolean);
  const allowed = [...new Set([...PRODUCTION_ORIGINS, ...configured])];
  const origin = normalizeOrigin(req.headers.get('origin') ?? '');
  return {
    ...BASE_CORS_HEADERS,
    ...(allowed.includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
  };
}
function preflight(req: Request): Response {
  const headers = corsHeadersFor(req);
  const permitted = !req.headers.get('origin') || Boolean(headers['Access-Control-Allow-Origin']);
  return new Response(null, { status: permitted ? 204 : 403, headers });
}
function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' },
  });
}


type UserRole = 'client' | 'company' | 'courier' | 'admin';
class AuthError extends Error { constructor(message: string, public status = 401) { super(message); } }
function serviceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL'); const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new AuthError('Supabase nao configurado', 500);
  return createClient(url, key, { auth: { persistSession: false } });
}
async function requireRole(req: Request, roles: UserRole[]) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) throw new AuthError('Nao autenticado', 401);
  const supabase = serviceClient(); const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) throw new AuthError('Token invalido ou expirado', 401);
  const { data: profile } = await supabase.from('users').select('user_type').eq('id', data.user.id).maybeSingle();
  const role = (profile?.user_type as UserRole) ?? 'client';
  if (!roles.includes(role)) throw new AuthError('Acesso negado', 403);
  return { userId: data.user.id, role, supabase };
}
function secureCode(digits = 6) { const bytes = new Uint32Array(1); crypto.getRandomValues(bytes);
  return String(bytes[0] % (10 ** digits)).padStart(digits, '0'); }

const sha256 = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))))
  .map(byte => byte.toString(16).padStart(2, '0')).join('');

class LogisticsError extends Error { constructor(message: string, public status = 422) { super(message); } }
function validCoordinate(value: unknown, min: number, max: number) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return false;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max;
}
function geoapifyApiKey() {
  const key = Deno.env.get('GEOAPIFY_API_KEY')?.trim();
  if (!key) throw new LogisticsError('Servico de localizacao nao configurado', 500);
  return key;
}
async function geocodeAddress(address: string) {
  const url = new URL('https://api.geoapify.com/v1/geocode/search');
  url.searchParams.set('text', address);
  url.searchParams.set('filter', 'countrycode:br');
  url.searchParams.set('bias', 'countrycode:br');
  url.searchParams.set('lang', 'pt');
  url.searchParams.set('limit', '1');
  url.searchParams.set('format', 'json');
  url.searchParams.set('apiKey', geoapifyApiKey());
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new LogisticsError(`Servico de geocodificacao indisponivel (${response.status})`, 503);
  const payload = await response.json();
  const match = payload?.results?.[0];
  if (!match) throw new LogisticsError('Endereco nao localizado. Confira rua, numero, bairro, cidade, UF e CEP.');
  if (!validCoordinate(match?.lat, -90, 90) || !validCoordinate(match?.lon, -180, 180)) {
    throw new LogisticsError('O servico de localizacao retornou coordenadas invalidas. Tente novamente.', 503);
  }
  console.info('[create-delivery-request] Geocodificacao aceita', {
    resultType: match?.result_type,
    matchType: match?.rank?.match_type,
    confidence: match?.rank?.confidence,
    countryCode: match?.country_code,
  });
  return { latitude: Number(match.lat), longitude: Number(match.lon), precision: String(match.result_type || 'unknown') };
}
async function realDrivingRoute(fromLat: number, fromLng: number, toLat: number, toLng: number) {
  const url = new URL('https://api.geoapify.com/v1/routing');
  url.searchParams.set('waypoints', `${fromLat},${fromLng}|${toLat},${toLng}`);
  url.searchParams.set('mode', 'drive');
  url.searchParams.set('type', 'balanced');
  url.searchParams.set('units', 'metric');
  url.searchParams.set('lang', 'pt-BR');
  url.searchParams.set('format', 'json');
  url.searchParams.set('apiKey', geoapifyApiKey());
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    console.error('[create-delivery-request] Geoapify Routing:', response.status, await response.text());
    throw new LogisticsError(`Servico de rotas indisponivel (${response.status})`, 503);
  }
  const payload = await response.json();
  const route = payload?.results?.[0];
  const distanceMeters = Number(route?.distance);
  const durationSeconds = Number(route?.time);
  if (!route || !Number.isFinite(distanceMeters) || distanceMeters < 0 || !Number.isFinite(durationSeconds)) {
    throw new LogisticsError('Nenhuma rota viaria foi encontrada entre a loja e o endereco informado.');
  }
  return { distanceKm: distanceMeters / 1000, durationMinutes: Math.ceil(durationSeconds / 60) };
}

serve(async req => {
  if (req.method === 'OPTIONS') return preflight(req);
  try {
    const { userId, role, supabase } = await requireRole(req, ['company', 'admin']);
    const body = await req.json();
    const { data: company } = await supabase.from('companies').select('id,owner_id,city_id,address,city,state,cep,latitude,longitude')
      .eq('id', body.companyId).maybeSingle();
    if (!company || (role !== 'admin' && company.owner_id !== userId)) return jsonResponse(req, { error: 'Empresa nao encontrada' }, 404);
    if (!company.city_id) return jsonResponse(req, { error: 'Empresa sem cidade configurada' }, 422);
    if (![body.recipientName, body.recipientPhone, body.deliveryAddress].every(v => typeof v === 'string' && v.trim()))
      return jsonResponse(req, { error: 'Destinatario, telefone e endereco sao obrigatorios' }, 400);
    const recipientPhone = String(body.recipientPhone).replace(/\D/g, '');
    if (recipientPhone.length < 10 || recipientPhone.length > 13) return jsonResponse(req, { error: 'Telefone do destinatario invalido' }, 400);
    const productDescription = String(body.productDescription ?? '').trim();
    const quantity = Math.trunc(Number(body.quantity));
    const merchandiseValue = Number(body.merchandiseValue ?? 0);
    const packageWeightKg = body.packageWeightKg === null || body.packageWeightKg === '' || body.packageWeightKg === undefined ? null : Number(body.packageWeightKg);
    if (productDescription.length < 2 || productDescription.length > 500) return jsonResponse(req, { error: 'Informe o produto ou conteudo do envio' }, 400);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) return jsonResponse(req, { error: 'Quantidade invalida' }, 400);
    if (!Number.isFinite(merchandiseValue) || merchandiseValue < 0 || merchandiseValue > 1000000) return jsonResponse(req, { error: 'Valor da mercadoria invalido' }, 400);
    if (packageWeightKg !== null && (!Number.isFinite(packageWeightKg) || packageWeightKg < 0.01 || packageWeightKg > 999)) return jsonResponse(req, { error: 'Peso do pacote invalido' }, 400);
    const packageType = ['document','parcel','food','fragile','other'].includes(body.packageType) ? body.packageType : 'parcel';
    const merchandisePaymentMethod = ['already_paid','cash_on_delivery','card_on_delivery','pix_on_delivery'].includes(body.merchandisePaymentMethod) ? body.merchandisePaymentMethod : 'already_paid';
    const merchandisePaymentStatus = merchandisePaymentMethod === 'already_paid' ? 'paid' : 'pending_collection';
    const deliveryFeePayer = ['company','recipient'].includes(body.deliveryFeePayer) ? body.deliveryFeePayer : 'company';
    const deliveryFeePaymentMethod = deliveryFeePayer === 'company' ? 'company_account' : (['cash_on_delivery','pix_on_delivery'].includes(body.deliveryFeePaymentMethod) ? body.deliveryFeePaymentMethod : 'cash_on_delivery');
    const clientRequestId = typeof body.clientRequestId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.clientRequestId) ? body.clientRequestId : null;
    if (body.confirm === true && !clientRequestId) return jsonResponse(req, { error: 'Identificador da solicitacao invalido. Recarregue a tela e tente novamente.' }, 400);
    if (body.confirm === true) {
      const { data: duplicate } = await supabase.from('delivery_requests').select('id,status').eq('company_id',company.id).eq('idempotency_key',clientRequestId).maybeSingle();
      if (duplicate) return jsonResponse(req, { error: 'Esta solicitacao ja foi criada. Consulte os envios recentes.', request: duplicate }, 409);
    }

    const { data: citySettings } = await supabase.from('city_operation_settings').select('*').eq('city_id', company.city_id).maybeSingle();
    const { data: globalSettings } = await supabase.from('platform_settings').select('*').order('created_at').limit(1).maybeSingle();
    if (citySettings && !citySettings.is_active) return jsonResponse(req, { error: 'Operacao indisponivel nesta cidade' }, 409);
    const baseFee = Number(globalSettings?.base_delivery_fee ?? citySettings?.base_delivery_fee ?? 5);
    const includedKm = Number(globalSettings?.included_delivery_km ?? citySettings?.included_delivery_km ?? 3);
    const extraKmFee = Number(globalSettings?.extra_km_fee ?? citySettings?.extra_km_fee ?? 0.5);
    const maxRadius = Number(citySettings?.max_radius_km ?? 15);

    let deliveryLatitude = Number(body.deliveryLatitude); let deliveryLongitude = Number(body.deliveryLongitude);
    if (!validCoordinate(body.deliveryLatitude, -90, 90) || !validCoordinate(body.deliveryLongitude, -180, 180)) {
      const located = await geocodeAddress(body.deliveryAddress.trim());
      deliveryLatitude = located.latitude; deliveryLongitude = located.longitude;
    }
    let storeLatitude = Number(company.latitude); let storeLongitude = Number(company.longitude);
    if (!validCoordinate(company.latitude, -90, 90) || !validCoordinate(company.longitude, -180, 180)) {
      const storeAddress = [company.address, company.city, company.state, company.cep ? `CEP ${company.cep}` : '', 'Brasil'].filter(Boolean).join(', ');
      const located = await geocodeAddress(storeAddress);
      storeLatitude = located.latitude; storeLongitude = located.longitude;
      await supabase.from('companies').update({ latitude: storeLatitude, longitude: storeLongitude }).eq('id', company.id);
    }

    const route = await realDrivingRoute(storeLatitude, storeLongitude, deliveryLatitude, deliveryLongitude);
    const distance = route.distanceKm; const duration = route.durationMinutes; const source = 'routing';
    if (distance > maxRadius) return jsonResponse(req, { error: 'Endereco fora da area de cobertura', maxRadiusKm: maxRadius }, 422);
    const extraDistanceKm = Math.max(0, distance - includedKm);
    const fee = Math.round((baseFee + extraDistanceKm * extraKmFee) * 100) / 100;
    if (body.confirm !== true) return jsonResponse(req, { quote: { fee, distanceKm: Number(distance.toFixed(2)), durationMinutes: duration || null, source, deliveryLatitude: Number.isFinite(deliveryLatitude) ? deliveryLatitude : null, deliveryLongitude: Number.isFinite(deliveryLongitude) ? deliveryLongitude : null } });
    const pickupCode = secureCode(6); const deliveryCode = secureCode(6);
    const { data, error } = await supabase.from('delivery_requests').insert({ company_id: company.id, city_id: company.city_id,
      external_reference: String(body.externalReference || '').trim() || null, recipient_name: body.recipientName.trim(), recipient_phone: recipientPhone,
      pickup_address: company.address, pickup_latitude: storeLatitude, pickup_longitude: storeLongitude,
      delivery_address: body.deliveryAddress.trim(), delivery_latitude: Number.isFinite(deliveryLatitude) ? deliveryLatitude : null, delivery_longitude: Number.isFinite(deliveryLongitude) ? deliveryLongitude : null,
      route_distance_km: Number(distance.toFixed(2)), route_duration_minutes: duration || null, route_source: source,
      quoted_fee: fee, charged_fee: fee, status: 'waiting_courier', pickup_code_hash: await sha256(pickupCode),
      delivery_code_hash: await sha256(deliveryCode), notes: String(body.notes || '').trim().slice(0,1000) || null,
      product_description: productDescription, quantity, package_type: packageType, package_weight_kg: packageWeightKg,
      merchandise_value: merchandiseValue, merchandise_payment_method: merchandisePaymentMethod,
      merchandise_payment_status: merchandisePaymentStatus, delivery_fee_payer: deliveryFeePayer,
      delivery_fee_payment_method: deliveryFeePaymentMethod, delivery_fee_payment_status: 'pending',
      idempotency_key: clientRequestId }).select('id,status,quoted_fee,route_distance_km,route_duration_minutes').single();
    if (error) throw error;
    const { data: couriers } = await supabase.from('couriers').select('id,user_id,users!inner(city_id)').eq('users.city_id',company.city_id).eq('approval_status','aprovado').eq('availability_status','online').limit(30);
    if (couriers?.length) {
      await supabase.from('dispatch_attempts').insert({ delivery_request_id: data.id, attempt_number: 1, radius_km: Math.min(maxRadius,5), candidate_ids: couriers.map(c=>c.id), expires_at: new Date(Date.now()+120000).toISOString() });
      await supabase.from('notifications').insert(couriers.map(c=>({user_id:c.user_id,title:'Nova entrega avulsa',message:`${quantity}x ${productDescription} · R$ ${fee.toFixed(2)}`,type:'delivery_available',data:{deliveryRequestId:data.id,distanceKm:Number(distance.toFixed(2)),fee}})));
    }
    return jsonResponse(req, { request: data, pickupCode, deliveryCode }, 201);
  } catch (error) {
    const status = error instanceof AuthError || error instanceof LogisticsError ? error.status : 500;
    return jsonResponse(req, { error: error instanceof Error ? error.message : 'Erro interno' }, status);
  }
});
