import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST') return json({ error: 'Método não permitido' }, 405)

  try {
    const auth = req.headers.get('Authorization') || ''
    if (!auth.startsWith('Bearer ')) return json({ error: 'Não autenticado' }, 401)
    const url = Deno.env.get('SUPABASE_URL')!
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false },
    })
    const { data: { user }, error: authError } = await userClient.auth.getUser(auth.slice(7))
    if (authError || !user) return json({ error: 'Sessão inválida' }, 401)

    const { orderId } = await req.json()
    if (typeof orderId !== 'string' || !/^[0-9a-f-]{36}$/i.test(orderId)) {
      return json({ error: 'Pedido inválido' }, 400)
    }
    const db = createClient(url, serviceKey, { auth: { persistSession: false } })
    const { data: order, error: orderError } = await db.from('orders')
      .select('id, client_id, status, payment_status, total_price')
      .eq('id', orderId).single()
    if (orderError || !order || order.client_id !== user.id) return json({ error: 'Pedido não encontrado' }, 404)

    const { data: payment, error: paymentError } = await db.from('payments')
      .select('id, gateway_payment_id, status, amount')
      .eq('order_id', orderId).maybeSingle()
    if (paymentError) throw paymentError
    if (!payment?.gateway_payment_id) return json({ status: 'pending' })

    const environment = Deno.env.get('ASAAS_ENVIRONMENT') === 'production' ? 'production' : 'sandbox'
    const key = Deno.env.get('ASAAS_API_KEY') || ''
    const prefix = environment === 'production' ? '$aact_prod_' : '$aact_hmlg_'
    if (!key.startsWith(prefix)) throw new Error('Configuração Asaas incompatível com o ambiente')
    const base = environment === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3'
    const response = await fetch(`${base}/payments/${encodeURIComponent(payment.gateway_payment_id)}`, {
      headers: { access_token: key, 'User-Agent': 'CidadeExpress/1.0' },
    })
    if (!response.ok) throw new Error(`Consulta ao Asaas falhou (${response.status})`)
    const remote = await response.json()
    if (remote.id !== payment.gateway_payment_id || remote.externalReference !== orderId ||
      Math.abs(Number(remote.value) - Number(order.total_price)) > 0.01) {
      throw new Error('Pagamento do Asaas não corresponde ao pedido')
    }

    const confirmed = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].includes(remote.status)
    if (!confirmed) return json({ status: remote.status })
    if (order.status === 'cancelled') {
      console.error(`[reconcile-payment] Pedido cancelado ${orderId} possui pagamento confirmado`)
      return json({ error: 'Pagamento confirmado em pedido cancelado; solicite análise do suporte' }, 409)
    }

    const netValue = Number(remote.netValue)
    if (!Number.isFinite(netValue) || netValue < 0) throw new Error('netValue invalido no Asaas')
    const { data: allocation, error: allocationError } = await db.from('payment_allocations')
      .select('*').eq('payment_id', payment.id).single()
    if (allocationError || !allocation) throw new Error('Alocacao financeira ausente')
    const platformCustody = allocation.payout_route === 'PLATFORM_CUSTODY'
    const splitResponse = platformCustody ? null : await fetch(`${base}/payments/splits/paid?paymentId=${encodeURIComponent(remote.id)}&limit=100`, {
      headers: { access_token: key, 'User-Agent': 'CidadeExpress/1.0' },
    })
    const splitBody = splitResponse?.ok ? await splitResponse.json() : { data: [] }
    const splits = platformCustody ? [] : (Array.isArray(splitBody?.data) ? splitBody.data : [])
    const companySplit = splits.find((item: any) => item.externalReference === `order:${orderId}:company`) || splits[0]
    const calculatedCompany = Math.floor(Math.round(netValue * 100) * Number(allocation.company_split_percent) / 100) / 100
    const companyActual = platformCustody ? 0
      : Number(companySplit?.value ?? companySplit?.totalValue ?? companySplit?.fixedValue ?? calculatedCompany)
    const { error: allocationUpdateError } = await db.from('payment_allocations').update({
      provider_net_amount: netValue,
      provider_fee_amount: Math.max(0, Number(remote.value) - netValue),
      company_split_actual: companyActual,
      provider_payment_status: remote.status,
      provider_split_status: platformCustody ? 'NOT_REQUESTED' : companySplit?.status || 'PENDING_RECONCILIATION',
      provider_split_id: companySplit?.id || null,
      store_payout_status: platformCustody ? 'PENDING_SUBACCOUNT' : 'SPLIT_SENT',
      provider_reconciled_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq('id', allocation.id)
    if (allocationUpdateError) throw allocationUpdateError

    // Primeiro o split idempotente; uma falha aqui não deixa o pedido avançar sem crédito.
    const { error: splitError } = await db.rpc('process_order_split', {
      p_order_id: orderId,
      p_paid_amount: Number(remote.value),
    })
    if (splitError) throw splitError
    const { error: paymentUpdateError } = await db.from('payments')
      .update({ status: 'paid', updated_at: new Date().toISOString() })
      .eq('id', payment.id)
    if (paymentUpdateError) throw paymentUpdateError
    if (order.status === 'pending' && order.payment_status !== 'paid') {
      const { error: updateError } = await db.from('orders')
        .update({ status: 'paid', payment_status: 'paid', updated_at: new Date().toISOString() })
        .eq('id', orderId).eq('status', 'pending')
      if (updateError) throw updateError
    } else if (order.payment_status !== 'paid') {
      const { error: updateError } = await db.from('orders')
        .update({ payment_status: 'paid', updated_at: new Date().toISOString() })
        .eq('id', orderId).neq('status', 'cancelled')
      if (updateError) throw updateError
    }
    return json({ status: 'confirmed' })
  } catch (error) {
    console.error('[reconcile-payment]', error)
    return json({ error: 'Não foi possível conferir o pagamento. Tente novamente.' }, 500)
  }
})
