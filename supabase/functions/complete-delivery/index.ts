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
    const { orderId, deliveryCode } = await req.json()
    if (typeof orderId !== 'string' || !/^[0-9a-f-]{36}$/i.test(orderId)
      || typeof deliveryCode !== 'string' || !/^(?:\d{4}|\d{6})$/.test(deliveryCode)) {
      return respond({ error: 'Pedido ou código inválido' }, 400)
    }
    const client = createClient(
      Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } },
    )
    const { data: { user }, error: authError } = await client.auth.getUser(authorization.slice(7))
    if (authError || !user) return respond({ error: 'Sessão inválida' }, 401)
    const { data, error } = await client.rpc('confirm_delivery', {
      p_order_id: orderId, p_code: deliveryCode,
    })
    if (error) return respond({ error: error.message }, 409)
    if (data !== true) return respond({ error: 'Código de entrega incorreto' }, 400)

    // Se a conta do entregador possui subconta Asaas, efetiva o repasse
    // externo após a confirmação. O registro local é idempotente para que
    // repetição da requisição não crie duas transferências.
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    const { data: payoutData } = await admin.from('orders').select('id, delivery_fee, courier_id, deliveries!inner(id)').eq('id', orderId).maybeSingle()
    const { data: courierRow } = (payoutData as any)?.courier_id
      ? await admin.from('couriers').select('user_id, pix_key, pix_key_type').eq('id', (payoutData as any).courier_id).maybeSingle()
      : { data: null }
    const { data: courierUser } = courierRow?.user_id
      ? await admin.from('users').select('asaas_wallet_id').eq('id', courierRow.user_id).maybeSingle()
      : { data: null }
    const walletId = courierUser?.asaas_wallet_id
    const amount = Number((payoutData as any)?.delivery_fee || 0)
    const pixKey = courierRow?.pix_key
    const pixKeyType = courierRow?.pix_key_type
    if ((walletId || pixKey) && amount > 0 && (payoutData as any)?.courier_id) {
      const environment = Deno.env.get('ASAAS_ENVIRONMENT') || 'sandbox'
      const baseUrl = environment === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3'
      const apiKey = Deno.env.get('ASAAS_API_KEY')
      const externalReference = `order:${orderId}:courier`
      const { data: existing } = await admin.from('courier_payouts').select('id, status, provider_transfer_id').eq('external_reference', externalReference).maybeSingle()
      if (!existing && apiKey) {
        const delivery = Array.isArray((payoutData as any).deliveries) ? (payoutData as any).deliveries[0] : (payoutData as any).deliveries
        const { data: payout } = await admin.from('courier_payouts').insert({
          order_id: orderId, delivery_id: delivery?.id, courier_id: (payoutData as any).courier_id,
          amount, external_reference: externalReference, environment, status: 'CREATED',
        }).select('id').single()
        const pixTypeMap: Record<string, string> = { cpf: 'CPF', cnpj: 'CNPJ', email: 'EMAIL', phone: 'PHONE', random: 'EVP' }
        const transferPayload = walletId
          ? { walletId, value: amount, externalReference }
          : { value: amount, pixAddressKey: pixKey, pixAddressKeyType: pixTypeMap[pixKeyType || ''] || 'EVP', externalReference }
        const transferResponse = await fetch(`${baseUrl}/transfers`, {
          method: 'POST', headers: { access_token: apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify(transferPayload),
        })
        const transferBody = await transferResponse.json()
        if (payout?.id && transferResponse.ok && transferBody?.id) {
          await admin.from('courier_payouts').update({ provider_transfer_id: transferBody.id, status: 'PENDING', provider_status: transferBody.status || 'PENDING' }).eq('id', payout.id)
        } else if (payout?.id) {
          await admin.from('courier_payouts').update({ status: 'FAILED', failure_reason: transferBody?.errors?.[0]?.description || 'Asaas recusou a transferência' }).eq('id', payout.id)
        }
      }
    }
    return respond({ success: true, orderId })
  } catch (error) {
    console.error('[complete-delivery]', error)
    return respond({ error: 'Não foi possível concluir a entrega' }, 500)
  }
})
