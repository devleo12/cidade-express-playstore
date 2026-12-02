import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
}
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
})

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST') return respond({ error: 'Método não permitido' }, 405)
  const authorization = req.headers.get('Authorization') || ''
  if (!authorization.startsWith('Bearer ')) return respond({ error: 'Não autenticado' }, 401)
  try {
    const { orderId } = await req.json()
    if (typeof orderId !== 'string' || !/^[0-9a-f-]{36}$/i.test(orderId)) {
      return respond({ error: 'Pedido inválido' }, 400)
    }
    const client = createClient(
      Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } },
    )
    const { data: { user }, error: authError } = await client.auth.getUser(authorization.slice(7))
    if (authError || !user) return respond({ error: 'Sessão inválida' }, 401)
    // O RPC valida identidade, aprovação, limite e disponibilidade e atualiza
    // pedido + entrega em uma transação. Nunca devolve o código de entrega.
    const { data, error } = await client.rpc('claim_delivery', { p_order_id: orderId })
    if (error) return respond({ error: error.message }, 409)
    return respond({ success: true, orderId: data.orderId, pickupCode: data.pickupCode })
  } catch (error) {
    console.error('[accept-delivery]', error)
    return respond({ error: 'Não foi possível aceitar a entrega' }, 500)
  }
})
