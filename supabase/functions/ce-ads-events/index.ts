import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

const ORIGIN = 'https://www.cidadeexpress.com.br'
const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Headers': 'authorization,apikey,content-type',
  'Cache-Control': 'no-store',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405)

  // O endpoint antigo aceitava campaignId + eventId escolhidos pelo cliente e
  // debitava a carteira do anunciante com service role. Até existir um token
  // de impressão assinado, de uso único e emitido pelo servidor, faturamento
  // iniciado pelo navegador permanece desativado (fail closed).
  const url = Deno.env.get('SUPABASE_URL') ?? ''
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
  const authorization = req.headers.get('Authorization') ?? ''
  if (!url || !anon || !authorization.startsWith('Bearer ')) return json({ error: 'UNAUTHENTICATED' }, 401)
  const auth = createClient(url, anon, {
    global:{ headers:{ Authorization:authorization } },
    auth:{ persistSession:false },
  })
  const { data:{ user }, error } = await auth.auth.getUser()
  if (error || !user) return json({ error: 'UNAUTHENTICATED' }, 401)
  return json({
    error: 'SECURE_IMPRESSION_TOKEN_REQUIRED',
    message: 'O faturamento de anúncios está temporariamente indisponível até a emissão segura do comprovante de impressão.',
  }, 503)
})
