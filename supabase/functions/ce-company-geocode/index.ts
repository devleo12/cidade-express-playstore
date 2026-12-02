import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { AuthError, requireRole } from '../_shared/auth.ts'

const BASE_HEADERS: Record<string,string> = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin',
}
const normalizeOrigin = (value: string) => value.trim().replace(/^['"]|['"]$/g, '').replace(/\/$/, '')
function cors(req: Request) {
  const origin = normalizeOrigin(req.headers.get('origin') || '')
  const allowed = ['https://www.cidadeexpress.com.br', ...(Deno.env.get('ALLOWED_ORIGINS') || '').split(',')]
    .map(normalizeOrigin).filter(Boolean)
  return { ...BASE_HEADERS, ...(allowed.includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}) }
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
})

class GeocodeError extends Error { constructor(message: string, readonly status = 422) { super(message) } }
function validCoordinate(value: unknown, min: number, max: number) {
  const number = Number(value)
  return value !== null && value !== '' && Number.isFinite(number) && number >= min && number <= max
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') {
    const headers = cors(req)
    return new Response(null, { status: !req.headers.get('origin') || headers['Access-Control-Allow-Origin'] ? 204 : 403, headers })
  }
  if (req.method !== 'POST') return json(req, { error: 'Método não permitido.' }, 405)
  try {
    const { userId, role } = await requireRole(req, ['company', 'admin'])
    const body = await req.json().catch(() => ({}))
    const companyId = String(body.companyId || '')
    if (!companyId) return json(req, { error: 'Loja obrigatória.' }, 400)
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false } })
    const { data: company, error } = await db.from('companies')
      .select('id,owner_id,address,city,state,cep').eq('id', companyId).maybeSingle()
    if (error || !company || (role !== 'admin' && company.owner_id !== userId)) {
      return json(req, { error: 'Loja não encontrada.' }, 404)
    }
    const apiKey = Deno.env.get('GEOAPIFY_API_KEY')?.trim()
    if (!apiKey) throw new GeocodeError('Serviço de localização não configurado.', 503)
    if (!company.address?.trim() || !company.city?.trim() || !company.state?.trim()) {
      throw new GeocodeError('Complete endereço, cidade e estado antes de confirmar a localização.')
    }
    const url = new URL('https://api.geoapify.com/v1/geocode/search')
    url.searchParams.set('text', [company.address, company.city, company.state,
      company.cep ? `CEP ${company.cep}` : '', 'Brasil'].filter(Boolean).join(', '))
    url.searchParams.set('filter', 'countrycode:br'); url.searchParams.set('bias', 'countrycode:br')
    url.searchParams.set('lang', 'pt'); url.searchParams.set('limit', '1'); url.searchParams.set('format', 'json')
    url.searchParams.set('apiKey', apiKey)
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new GeocodeError(`Serviço de localização indisponível (${response.status}).`, 503)
    const payload = await response.json(); const match = payload?.results?.[0]
    if (!match || !validCoordinate(match.lat, -90, 90) || !validCoordinate(match.lon, -180, 180)) {
      throw new GeocodeError('Endereço não localizado. Confira rua, número, cidade, UF e CEP.')
    }
    const broadResults = new Set(['country','state','county','city','district','postcode'])
    const confidence = Number(match?.rank?.confidence ?? 0)
    if (broadResults.has(String(match.result_type || '')) || confidence < 0.45) {
      throw new GeocodeError('O endereço está pouco preciso. Informe rua e número ou confirme a localização por GPS.')
    }
    const latitude = Number(match.lat); const longitude = Number(match.lon)
    const { error: updateError } = await db.from('companies').update({ latitude, longitude }).eq('id', company.id)
    if (updateError) throw updateError
    return json(req, { success: true, latitude, longitude, precision: match.result_type,
      formattedAddress: String(match.formatted || '') })
  } catch (error) {
    if (error instanceof AuthError) return json(req, { error: error.message }, error.status)
    if (error instanceof GeocodeError) return json(req, { error: error.message }, error.status)
    console.error('[ce-company-geocode]', error instanceof Error ? error.message : 'unknown')
    return json(req, { error: 'Não foi possível confirmar a localização da loja.' }, 500)
  }
})
