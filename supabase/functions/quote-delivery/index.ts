import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { AuthError, requireUser } from '../_shared/auth.ts'

const PRODUCTION_ORIGINS = ['https://www.cidadeexpress.com.br']
const BASE_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
}
const normalizeOrigin = (value: string) => value.trim().replace(/^['"]|['"]$/g, '').replace(/\/$/, '')
function corsHeadersFor(req: Request) {
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(normalizeOrigin).filter(Boolean)
  const origin = normalizeOrigin(req.headers.get('origin') ?? '')
  const allowed = [...new Set([...PRODUCTION_ORIGINS, ...configured])]
  return { ...BASE_CORS_HEADERS, ...(allowed.includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}) }
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
})

function validCoordinate(value: unknown, min: number, max: number) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return false
  const number = Number(value)
  return Number.isFinite(number) && number >= min && number <= max
}

class LogisticsError extends Error {
  constructor(message: string, public status = 422) { super(message) }
}

class RoutingError extends LogisticsError {
  constructor(message: string, status: number, public code: 'NO_ROUTABLE_EDGE' | 'NO_PATH' | 'PROVIDER_ERROR') {
    super(message, status)
  }
}

function geoapifyApiKey() {
  const key = Deno.env.get('GEOAPIFY_API_KEY')?.trim()
  if (!key) throw new LogisticsError('Serviço de localização não configurado.', 500)
  return key
}

type StructuredAddress = { street?: string; housenumber?: string; postcode?: string; city?: string; state?: string }

async function geocodeAddress(address: string | StructuredAddress) {
  const url = new URL('https://api.geoapify.com/v1/geocode/search')
  if (typeof address === 'string') {
    url.searchParams.set('text', address)
  } else {
    for (const key of ['street', 'housenumber', 'postcode', 'city', 'state'] as const) {
      const value = address[key]?.trim()
      if (value) url.searchParams.set(key, value)
    }
    url.searchParams.set('country', 'Brasil')
  }
  url.searchParams.set('filter', 'countrycode:br')
  url.searchParams.set('bias', 'countrycode:br')
  url.searchParams.set('lang', 'pt')
  url.searchParams.set('limit', '1')
  url.searchParams.set('format', 'json')
  url.searchParams.set('apiKey', geoapifyApiKey())
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw new LogisticsError(`Serviço de geocodificação indisponível (${response.status}).`, 503)
  const payload = await response.json()
  const match = payload?.results?.[0]
  if (!match) {
    throw new LogisticsError('Endereço não localizado. Confira rua, número, bairro, cidade, UF e CEP.')
  }
  if (!validCoordinate(match?.lat, -90, 90) || !validCoordinate(match?.lon, -180, 180)) {
    throw new LogisticsError('O serviço de localização retornou coordenadas inválidas. Tente novamente.', 503)
  }
  console.info('[quote-delivery] Geocodificação aceita', {
    resultType: match?.result_type,
    matchType: match?.rank?.match_type,
    confidence: match?.rank?.confidence,
    countryCode: match?.country_code,
  })
  return { latitude: Number(match.lat), longitude: Number(match.lon), displayName: String(match.formatted || ''), precision: String(match.result_type || 'unknown') }
}

async function realDrivingRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  mode: 'drive' | 'motorcycle' = 'drive',
) {
  const url = new URL('https://api.geoapify.com/v1/routing')
  url.searchParams.set('waypoints', `${fromLat},${fromLng}|${toLat},${toLng}`)
  url.searchParams.set('mode', mode)
  url.searchParams.set('type', 'balanced')
  url.searchParams.set('units', 'metric')
  url.searchParams.set('lang', 'pt-BR')
  url.searchParams.set('format', 'json')
  url.searchParams.set('apiKey', geoapifyApiKey())
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!response.ok) {
    const text = await response.text()
    let providerMessage = ''
    try {
      const payload = JSON.parse(text)
      providerMessage = typeof payload?.message === 'string' ? payload.message : ''
    } catch {
      providerMessage = text
    }
    console.warn('[quote-delivery] routing_provider_status', response.status)
    if (response.status === 400 && providerMessage.startsWith('No suitable edges near location')) {
      throw new RoutingError('O ponto informado está distante de uma via acessível.', 422, 'NO_ROUTABLE_EDGE')
    }
    if (response.status === 400 && providerMessage.startsWith('No path could be found')) {
      throw new RoutingError('Não foi encontrada uma ligação viária entre os endereços.', 422, 'NO_PATH')
    }
    throw new RoutingError(`Serviço de rotas indisponível (${response.status}).`, 503, 'PROVIDER_ERROR')
  }
  const payload = await response.json()
  const route = payload?.results?.[0]
  const distanceMeters = Number(route?.distance)
  const durationSeconds = Number(route?.time)
  if (!route || !Number.isFinite(distanceMeters) || distanceMeters < 0 || !Number.isFinite(durationSeconds)) {
    throw new LogisticsError('Nenhuma rota viária foi encontrada entre a loja e o endereço informado.')
  }
  return { distanceKm: distanceMeters / 1000, durationMinutes: Math.ceil(durationSeconds / 60) }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    const headers = corsHeadersFor(req)
    return new Response(null, { status: !req.headers.get('origin') || headers['Access-Control-Allow-Origin'] ? 204 : 403, headers })
  }
  try {
    const body = await req.json()
    // A cotacao e solicitada pelo cliente no carrinho. O JWT continua sendo
    // validado no servidor, mas a operacao nao pode exigir papel de lojista.
    await requireUser(req)
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    const { data: company, error: companyError } = await db.from('companies')
      .select('id,city_id,address,city,state,cep,latitude,longitude').eq('id', body.companyId).single()
    if (companyError || !company) return json(req, { error: 'Loja não encontrada.' }, 404)

    let storeLatitude = Number(company.latitude)
    let storeLongitude = Number(company.longitude)
    if (!validCoordinate(storeLatitude, -90, 90) || !validCoordinate(storeLongitude, -180, 180)) {
      const storeAddress = [company.address, company.city, company.state, company.cep ? `CEP ${company.cep}` : '', 'Brasil'].filter(Boolean).join(', ')
      const located = await geocodeAddress(storeAddress)
      storeLatitude = located.latitude
      storeLongitude = located.longitude
      await db.from('companies').update({ latitude: storeLatitude, longitude: storeLongitude }).eq('id', company.id)
    }

    let deliveryLatitude = Number(body.latitude)
    let deliveryLongitude = Number(body.longitude)
    let deliveryLocationPrecision = 'gps'
    if (!validCoordinate(deliveryLatitude, -90, 90) || !validCoordinate(deliveryLongitude, -180, 180)) {
      if (typeof body.deliveryAddress !== 'string' || body.deliveryAddress.trim().length < 8) {
        return json(req, { error: 'Informe o endereço completo da entrega.' }, 422)
      }
      const parts = body.deliveryAddressParts && typeof body.deliveryAddressParts === 'object'
        ? body.deliveryAddressParts as StructuredAddress
        : body.deliveryAddress.trim()
      const located = await geocodeAddress(parts)
      deliveryLatitude = located.latitude
      deliveryLongitude = located.longitude
      deliveryLocationPrecision = located.precision
    }

    let route: Awaited<ReturnType<typeof realDrivingRoute>>
    let routeSource = 'geoapify_routing'
    try {
      route = await realDrivingRoute(storeLatitude, storeLongitude, deliveryLatitude, deliveryLongitude)
    } catch (error) {
      if (!(error instanceof RoutingError) || error.code !== 'NO_ROUTABLE_EDGE') throw error

      // GPS e centroides de prédios podem ficar dentro do lote e longe do
      // grafo viário. Reancore os pontos pela rua/CEP antes de rejeitar.
      const storeStreet = await geocodeAddress({
        street: String(company.address || '').split(',')[0]?.trim(),
        postcode: String(company.cep || ''),
        city: String(company.city || ''),
        state: String(company.state || ''),
      })
      const deliveryParts = body.deliveryAddressParts && typeof body.deliveryAddressParts === 'object'
        ? body.deliveryAddressParts as StructuredAddress
        : null
      const deliveryStreet = await geocodeAddress(deliveryParts
        ? {
            street: deliveryParts.street,
            postcode: deliveryParts.postcode,
            city: deliveryParts.city,
            state: deliveryParts.state,
          }
        : String(body.deliveryAddress || ''))
      try {
        route = await realDrivingRoute(
          storeStreet.latitude,
          storeStreet.longitude,
          deliveryStreet.latitude,
          deliveryStreet.longitude,
          'motorcycle',
        )
        routeSource = 'geoapify_routing_street_fallback'
      } catch (fallbackError) {
        if (fallbackError instanceof RoutingError &&
          (fallbackError.code === 'NO_ROUTABLE_EDGE' || fallbackError.code === 'NO_PATH')) {
          throw new LogisticsError(
            'Não foi possível ligar o endereço a uma via de entrega. Confira rua, número, cidade e CEP.',
            422,
          )
        }
        throw fallbackError
      }
    }
    const [{ data: city }, { data: global }] = await Promise.all([
      db.from('city_operation_settings').select('*').eq('city_id', company.city_id).maybeSingle(),
      db.from('platform_settings').select('*').limit(1).single(),
    ])
    // A tela Configurações grava a regra global; ela é a fonte de verdade para novos pedidos.
    const pick = (key: string, fallback: number) => Number(global?.[key] ?? city?.[key] ?? fallback)
    const baseFee = pick('base_delivery_fee', 5)
    const includedKm = pick('included_delivery_km', 3)
    const extraKmFee = pick('extra_km_fee', 0.5)
    const maxRadius = Number(city?.max_radius_km ?? 15)

    if (route.distanceKm > maxRadius) {
      return json(req, { error: 'Endereço fora da área de cobertura.', distanceKm: Number(route.distanceKm.toFixed(2)), maxRadiusKm: maxRadius }, 422)
    }
    const extraDistanceKm = Math.max(0, route.distanceKm - includedKm)
    const fee = Math.round((baseFee + extraDistanceKm * extraKmFee) * 100) / 100
    return json(req, {
      fee: Number(fee.toFixed(2)),
      distanceKm: Number(route.distanceKm.toFixed(2)),
      durationMinutes: route.durationMinutes,
      source: routeSource,
      deliveryLatitude,
      deliveryLongitude,
      deliveryLocationPrecision,
      storeLatitude,
      storeLongitude,
      parameters: { baseFee, includedKm, extraKmFee, extraDistanceKm: Number(extraDistanceKm.toFixed(3)) },
    })
  } catch (error) {
    if (!(error instanceof LogisticsError) || error.status >= 500) console.error('[quote-delivery] quote_unavailable')
    const status = error instanceof LogisticsError || error instanceof AuthError ? error.status : 500
    return json(req, { error: (error instanceof LogisticsError || error instanceof AuthError) && error.status < 500 ? error.message : 'Não foi possível calcular a rota real da entrega.' }, status)
  }
})
