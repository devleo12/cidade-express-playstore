import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

const cors = {
  'Access-Control-Allow-Origin': 'https://www.cidadeexpress.com.br',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin',
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
})

serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST') return reply({ error: 'Método não permitido' }, 405)
  const authorization = req.headers.get('Authorization') || ''
  if (!authorization.startsWith('Bearer ')) return reply({ error: 'Não autenticado' }, 401)
  try {
    const url = Deno.env.get('SUPABASE_URL') || ''
    const anon = Deno.env.get('SUPABASE_ANON_KEY') || ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
    const apiKey = (Deno.env.get('ABACATEPAY_API_KEY') || '').trim()
    const environment = Deno.env.get('ABACATEPAY_ENVIRONMENT') === 'production' ? 'production' : 'sandbox'
    const webhookSecret = (Deno.env.get('ABACATEPAY_WEBHOOK_SECRET') || '').trim()
    const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } })
    const service = createClient(url, serviceKey)
    const { data: { user }, error } = await userClient.auth.getUser(authorization.slice(7))
    if (error || !user) return reply({ error: 'Sessão inválida' }, 401)
    const { data: actor } = await service.from('users').select('user_type').eq('id', user.id).maybeSingle()
    if (actor?.user_type !== 'admin') return reply({ error: 'Acesso restrito ao administrador' }, 403)
    if (!apiKey) return reply({ error: 'A chave ABACATEPAY_API_KEY ainda não foi cadastrada no Supabase.' }, 503)
    const expectedPrefix = environment === 'production' ? 'abc_prod_' : 'abc_dev_'
    if (!apiKey.startsWith(expectedPrefix)) return reply({ error: `A chave não corresponde ao ambiente ${environment}.` }, 503)
    const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }
    const storeResponse = await fetch('https://api.abacatepay.com/v2/stores/get', { headers, signal: AbortSignal.timeout(10_000) })
    const storeEnvelope = await storeResponse.json().catch(() => ({}))
    if (!storeResponse.ok || storeEnvelope?.success !== true || !storeEnvelope?.data?.id) {
      return reply({ error: storeResponse.status === 403 ? 'A chave não possui a permissão STORE:READ.' : 'A AbacatePay recusou a chave configurada.', code: `ABACATEPAY_${storeResponse.status}` }, storeResponse.status === 401 || storeResponse.status === 403 ? storeResponse.status : 502)
    }
    const body = await req.json().catch(() => ({}))
    if (body.action === 'register-webhook') {
      if (!webhookSecret.startsWith('whsec_') || webhookSecret.length < 32) return reply({ error: 'Configure ABACATEPAY_WEBHOOK_SECRET no formato whsec_, com uma chave aleatória forte.' }, 503)
      const endpoint = `${url}/functions/v1/abacatepay-webhook`
      const webhookResponse = await fetch('https://api.abacatepay.com/v2/webhooks/create', {
        method: 'POST', headers, signal: AbortSignal.timeout(10_000), body: JSON.stringify({
          name: `Cidade Express ${environment}`,
          endpoint, secret: webhookSecret,
          events: ['transparent.completed','transparent.refunded','transparent.disputed','transparent.lost'],
        }),
      })
      const webhookEnvelope = await webhookResponse.json().catch(() => ({}))
      if (!webhookResponse.ok || webhookEnvelope?.success !== true) return reply({ error: webhookResponse.status === 403 ? 'A chave não possui a permissão WEBHOOK:CREATE.' : 'Não foi possível registrar o webhook.', code: `ABACATEPAY_${webhookResponse.status}` }, webhookResponse.status === 403 ? 403 : 502)
      return reply({ success: true, environment, store: { id: storeEnvelope.data.id, name: storeEnvelope.data.name }, webhook: { id: webhookEnvelope.data?.id, registered: true }, secretsReady: true })
    }
    return reply({ success: true, environment, store: { id: storeEnvelope.data.id, name: storeEnvelope.data.name }, webhookSecretConfigured: webhookSecret.length >= 24, apiKeyValid: true })
  } catch (error) {
    console.error('[abacatepay-setup]', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Não foi possível validar a integração agora.' }, 500)
  }
})
