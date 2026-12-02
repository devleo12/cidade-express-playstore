/**
 * Edge Function para Webhooks do Asaas
 * Processa notificacoes de pagamento do Asaas
 *
 * Secrets necessarios:
 * - ASAAS_WEBHOOK_TOKEN: Token para validar requisicoes do webhook (OBRIGATORIO)
 * - SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
 */

import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, asaas-access-token',
}

/** Comparacao em tempo constante para evitar timing attack no token. */
function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const ba = enc.encode(a)
  const bb = enc.encode(b)
  if (ba.length !== bb.length) return false
  let diff = 0
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i]
  return diff === 0
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    // -----------------------------------------------------------------
    // VALIDACAO DO TOKEN DO WEBHOOK — sempre obrigatoria.
    //
    // Antes, quando ASAAS_WEBHOOK_TOKEN nao estava configurado a validacao
    // era pulada por completo: qualquer pessoa podia enviar um
    // PAYMENT_CONFIRMED forjado e marcar pedidos como pagos de graca.
    // -----------------------------------------------------------------
    const configuredToken = Deno.env.get('ASAAS_WEBHOOK_TOKEN')
    const receivedToken =
      req.headers.get('asaas-access-token') || req.headers.get('x-asaas-access-token') || ''

    if (!configuredToken) {
      console.error('[asaas-webhook] ASAAS_WEBHOOK_TOKEN nao configurado — recusando requisicao')
      return new Response(JSON.stringify({ error: 'Webhook nao configurado' }), {
        status: 503,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    if (!timingSafeEqual(receivedToken, configuredToken)) {
      console.warn('[asaas-webhook] Token invalido — requisicao recusada', {
        headerPresent: receivedToken.length > 0,
        configuredLength: configuredToken.length,
        receivedLength: receivedToken.length,
      })
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Parse do body
    const body = await req.json()
    const { event, payment, subscription, transfer, additionalInfo } = body

    console.log(`[asaas-webhook] Event: ${event}`)

    // Criar cliente Supabase
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // -----------------------------------------------------------------
    // IDEMPOTENCIA
    //
    // O Asaas reenvia eventos e dispara PAYMENT_RECEIVED e PAYMENT_CONFIRMED
    // para a mesma cobranca. Sem esta trava o split era creditado duas vezes
    // na carteira da empresa e do entregador.
    // -----------------------------------------------------------------
    const eventKey = [
      event,
      additionalInfo?.splitId ?? payment?.id ?? subscription?.id ?? transfer?.id ?? 'sem-id',
    ].join(':')

    const { error: dedupeError } = await supabaseClient
      .from('webhook_events')
      .insert({ provider: 'asaas', event_key: eventKey, payload: body })

    if (dedupeError) {
      // 23505 = unique_violation -> evento ja processado
      if (dedupeError.code === '23505') {
        console.log(`[asaas-webhook] Evento duplicado ignorado: ${eventKey}`)
        return new Response(JSON.stringify({ success: true, duplicated: true }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200,
        })
      }
      console.error('[asaas-webhook] Erro ao registrar evento:', dedupeError)
      throw dedupeError
    }

    // Processar evento.
    // Se o processamento falhar, a marca de idempotencia e removida para
    // que a retentativa do Asaas possa reprocessar o evento.
    try {
    switch (event) {
      // ========== EVENTOS DE PAGAMENTO ==========
      case 'PAYMENT_RECEIVED':
      case 'PAYMENT_CONFIRMED': {
        await handlePaymentConfirmed(supabaseClient, payment)
        break
      }

      case 'PAYMENT_OVERDUE': {
        await handlePaymentOverdue(supabaseClient, payment)
        break
      }

      case 'PAYMENT_REFUNDED': {
        await handlePaymentRefunded(supabaseClient, payment)
        break
      }

      case 'PAYMENT_DELETED':
      case 'PAYMENT_CANCELLED': {
        await handlePaymentCancelled(supabaseClient, payment)
        break
      }

      case 'PAYMENT_CREATED': {
        await handlePaymentCreated(supabaseClient, payment)
        break
      }

      case 'PAYMENT_VOIDED': {
        await handlePaymentVoided(supabaseClient, payment)
        break
      }

      case 'PAYMENT_SPLIT_DIVERGENCE_BLOCK':
      case 'PAYMENT_SPLIT_DIVERGENCE_BLOCK_FINISHED':
      case 'PAYMENT_SPLIT_CANCELLED':
      case 'PAYMENT_SPLIT_DONE': {
        await handleSplitEvent(supabaseClient, event, payment, additionalInfo, body)
        break
      }

      // ========== EVENTOS DE ASSINATURA ==========
      case 'SUBSCRIPTION_CREATED': {
        await handleSubscriptionCreated(supabaseClient, subscription)
        break
      }

      case 'SUBSCRIPTION_UPDATED': {
        await handleSubscriptionUpdated(supabaseClient, subscription)
        break
      }

      case 'SUBSCRIPTION_CANCELLED': {
        await handleSubscriptionCancelled(supabaseClient, subscription)
        break
      }

      // ========== EVENTOS DE TRANSFERÊNCIA ==========
      case 'TRANSFER_CREATED': {
        await handleTransferCreated(supabaseClient, transfer)
        break
      }

      case 'TRANSFER_PENDING': {
        await handleCourierPayoutTransfer(supabaseClient, transfer, 'PENDING')
        break
      }

      case 'TRANSFER_CONFIRMED': {
        await handleTransferConfirmed(supabaseClient, transfer)
        await handleCourierPayoutTransfer(supabaseClient, transfer, 'DONE')
        break
      }

      case 'TRANSFER_DONE': {
        await handleTransferConfirmed(supabaseClient, transfer)
        await handleCourierPayoutTransfer(supabaseClient, transfer, 'DONE')
        break
      }

      case 'TRANSFER_FAILED': {
        await handleTransferFailed(supabaseClient, transfer)
        await handleCourierPayoutTransfer(supabaseClient, transfer, 'FAILED')
        break
      }

      case 'TRANSFER_CANCELLED': {
        await handleCourierPayoutTransfer(supabaseClient, transfer, 'CANCELLED')
        break
      }

      default:
        console.log(`[asaas-webhook] Unhandled event: ${event}`)
    }
    } catch (processingError) {
      console.error('[asaas-webhook] Falha ao processar — liberando para retentativa:', processingError)
      await supabaseClient
        .from('webhook_events')
        .delete()
        .eq('provider', 'asaas')
        .eq('event_key', eventKey)
      throw processingError
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })

  } catch (error: any) {
    console.error("[asaas-webhook] Error:", error)
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    })
  }
})

// ========== HANDLERS DE EVENTOS ==========

async function handlePaymentConfirmed(supabase: any, payment: any) {
  if (!payment?.id) throw new Error('Evento de pagamento sem payment.id')
  // O webhook e apenas um sinal. O estado financeiro e confirmado diretamente
  // no Asaas antes de qualquer pedido ser marcado como pago.
  const environment = Deno.env.get('ASAAS_ENVIRONMENT') === 'production' ? 'production' : 'sandbox'
  const apiKey = Deno.env.get('ASAAS_API_KEY') || ''
  if (!apiKey) throw new Error('ASAAS_API_KEY nao configurada')
  const apiBase = environment === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3'
  const providerResponse = await fetch(`${apiBase}/payments/${encodeURIComponent(payment.id)}`, {
    headers: { access_token: apiKey, 'User-Agent': Deno.env.get('ASAAS_USER_AGENT') || 'CidadeExpress/1.0' },
  })
  const providerPayment = await providerResponse.json().catch(() => ({}))
  if (!providerResponse.ok || providerPayment?.id !== payment.id ||
      !['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].includes(providerPayment?.status)) {
    throw new Error(`Pagamento ${payment.id} nao confirmado diretamente no Asaas`)
  }
  payment = providerPayment
  const { data: storedPayment, error: paymentLookupError } = await supabase
    .from('payments')
    .select('id, order_id, status, amount')
    .eq('gateway_payment_id', payment.id)
    .maybeSingle()
  if (paymentLookupError) throw paymentLookupError
  if (!storedPayment) throw new Error(`Pagamento ${payment.id} ainda nao encontrado no sistema`)
  const orderId = storedPayment.order_id
  if (payment.externalReference && payment.externalReference !== orderId) {
    throw new Error(`Referencia do pagamento ${payment.id} diverge do pedido registrado`)
  }

  console.log(`[asaas-webhook] Payment confirmed for order: ${orderId}`)

  // Buscar pedido atual
  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select('id, status, payment_status, company_id, client_id')
    .eq('id', orderId)
    .single()

  if (orderError) {
    throw orderError
  }
  if (order.status === 'cancelled') {
    throw new Error(`Pedido ${orderId} foi cancelado; pagamento exige conciliacao manual`)
  }

  // Buscar dados da empresa para notificação e split
  const { data: company } = await supabase
    .from('companies')
    .select('owner_id, name')
    .eq('id', order.company_id)
    .single()

  // -----------------------------------------------------------------
  // SPLIT FINANCEIRO
  //
  // Delegado a funcao SQL `process_order_split`, que roda numa unica
  // transacao e e idempotente (grava em platform_fees com UNIQUE(order_id)).
  // A versao anterior fazia read-modify-write em `wallets.balance` a partir
  // do JS, o que perdia creditos concorrentes e podia creditar duas vezes.
  // Tambem confere o valor pago contra o total do pedido.
  // -----------------------------------------------------------------
  const paidAmount = Number(payment?.value ?? 0)
  if (Math.abs(paidAmount - Number(storedPayment.amount)) > 0.01) {
    throw new Error(`Valor recebido diverge da cobranca registrada para ${orderId}`)
  }
  const { data: allocation, error: allocationReadError } = await supabase
    .from('payment_allocations').select('*').eq('payment_id', storedPayment.id).single()
  if (allocationReadError || !allocation) throw new Error(`Alocacao financeira ausente para ${orderId}`)
  const netAmount = Number(payment?.netValue)
  if (!Number.isFinite(netAmount) || netAmount < 0) throw new Error(`netValue invalido para ${orderId}`)
  const netCents = Math.round(netAmount * 100)
  const platformCustody = allocation.payout_route === 'PLATFORM_CUSTODY'
  // O valor efetivo do split vem do proprio Asaas. O calculo percentual e
  // apenas fallback temporario quando a listagem ainda estiver eventual-consistente.
  let companyActualCents = platformCustody ? 0
    : Math.round(Number(allocation.company_split_actual ?? 0) * 100)
      || Math.floor(netCents * Number(allocation.company_split_percent) / 100)
  let providerSplitStatus = platformCustody ? 'NOT_REQUESTED' : 'PENDING_RECONCILIATION'
  let providerSplitId: string | null = null
  if (!platformCustody) try {
    const environment = Deno.env.get('ASAAS_ENVIRONMENT') === 'production' ? 'production' : 'sandbox'
    const apiKey = Deno.env.get('ASAAS_API_KEY') || ''
    const apiBase = environment === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3'
    const splitRes = await fetch(`${apiBase}/payments/splits/paid?paymentId=${encodeURIComponent(payment.id)}&limit=100`, {
      headers: { access_token: apiKey, 'User-Agent': Deno.env.get('ASAAS_USER_AGENT') || 'CidadeExpress/1.0' },
    })
    if (splitRes.ok) {
      const splitBody = await splitRes.json()
      const splits = Array.isArray(splitBody?.data) ? splitBody.data : []
      const companySplit = splits.find((item: any) => item.externalReference === `order:${orderId}:company`) || splits[0]
      if (companySplit) {
        const actual = Number(companySplit.value ?? companySplit.totalValue ?? companySplit.fixedValue)
        if (Number.isFinite(actual) && actual >= 0) companyActualCents = Math.round(actual * 100)
        providerSplitStatus = String(companySplit.status || 'UNKNOWN')
        providerSplitId = companySplit.id || null
      }
    }
  } catch (splitError) {
    console.warn('[asaas-webhook] split ainda nao conciliado', splitError)
  }
  const providerFeeCents = Math.max(0, Math.round(paidAmount * 100) - netCents)
  const { error: allocationUpdateError } = await supabase.from('payment_allocations').update({
    provider_net_amount: netAmount, provider_fee_amount: providerFeeCents / 100,
    company_split_actual: companyActualCents / 100, provider_payment_status: payment.status,
    provider_split_status: providerSplitStatus, provider_split_id: providerSplitId,
    store_payout_status: platformCustody ? 'PENDING_SUBACCOUNT' : 'SPLIT_SENT',
    provider_reconciled_at: new Date().toISOString(),
    status: 'CONFIRMED', updated_at: new Date().toISOString(),
  }).eq('id', allocation.id)
  if (allocationUpdateError) throw allocationUpdateError

  const retainedCents = netCents - companyActualCents
  const courierLiabilityCents = Math.round(Number(allocation.delivery_liability) * 100)
  const ledgerRows: any[] = [{
    order_id: orderId, payment_id: storedPayment.id, entry_type: 'PLATFORM_CASH_RECEIVED',
    account_type: 'PLATFORM_ASAAS', direction: 'CREDIT', amount: retainedCents / 100,
    environment, correlation_id: storedPayment.id,
    external_reference: `payment:${payment.id}:platform-cash`,
    metadata: { providerNetValue: netAmount, providerFee: providerFeeCents / 100 },
  }]
  if (courierLiabilityCents > 0) ledgerRows.push({
    order_id: orderId, payment_id: storedPayment.id, entry_type: 'COURIER_PAYABLE_RESERVED',
    account_type: 'COURIER_PAYABLE', direction: 'CREDIT', amount: courierLiabilityCents / 100,
    environment, correlation_id: storedPayment.id,
    external_reference: `payment:${payment.id}:courier-payable`,
    metadata: { deliveryPayer: allocation.delivery_payer },
  })
  if (platformCustody && Number(allocation.company_gross_expected) > 0) ledgerRows.push({
    order_id: orderId, payment_id: storedPayment.id, entry_type: 'STORE_PAYABLE_RESERVED',
    account_type: 'STORE_PAYABLE', account_reference: order.company_id,
    direction: 'CREDIT', amount: Number(allocation.company_gross_expected),
    environment, correlation_id: storedPayment.id,
    external_reference: `payment:${payment.id}:store-payable`,
    metadata: { reason: 'SUBACCOUNT_REQUIRED', payoutRoute: 'PLATFORM_CUSTODY' },
  })
  const safeRows = ledgerRows.filter(row => row.amount > 0)
  if (safeRows.length) {
    const { error: ledgerError } = await supabase.from('financial_ledger').upsert(safeRows, {
      onConflict: 'entry_type,external_reference,direction,account_type', ignoreDuplicates: true,
    })
    if (ledgerError) throw ledgerError
  }

  // Eventos repetidos não podem fazer um pedido em preparo voltar para "paid".
  const orderUpdate = order.status === 'pending'
    ? { payment_status: 'paid', status: 'paid', updated_at: new Date().toISOString() }
    : { payment_status: 'paid', updated_at: new Date().toISOString() }
  const { error: updateError } = await supabase.from('orders')
    .update(orderUpdate).eq('id', orderId).eq('status', order.status)
  if (updateError) throw updateError
  const { error: paymentUpdateError } = await supabase.from('payments')
    .update({ status: 'paid', updated_at: new Date().toISOString() })
    .eq('id', storedPayment.id)
  if (paymentUpdateError) throw paymentUpdateError

  // Notificar empresa - pagamento recebido, pedido pronto para preparação
  if (company?.owner_id) {
    await supabase
      .from('notifications')
      .insert({
        user_id: company.owner_id,
        title: '💰 Pagamento Recebido!',
        message: platformCustody
          ? `Pagamento do pedido #${orderId.slice(0, 8)} foi confirmado e está temporariamente na conta principal. Crie e aprove sua subconta Asaas para receber o saldo disponível.`
          : `Pagamento do pedido #${orderId.slice(0, 8)} foi confirmado. O pedido está pronto para ser preparado.`,
        type: 'payment_received',
        data: { orderId, paymentId: payment.id }
      })
  }

  // Notificar cliente
  if (order.client_id) {
    await supabase
      .from('notifications')
      .insert({
        user_id: order.client_id,
        title: '✅ Pagamento Confirmado',
        message: `Seu pagamento foi confirmado! O pedido #${orderId.slice(0, 8)} está sendo preparado.`,
        type: 'payment_confirmed',
        data: { orderId, paymentId: payment.id }
      })
  }

  // Inserir mensagem de sistema no chat do pedido
  try {
    const senderForSystem = order.client_id
    if (senderForSystem) {
      await supabase.from('order_messages').insert({
        order_id: orderId,
        sender_id: senderForSystem,
        sender_role: 'system',
        message: '💳 Pagamento confirmado — pedido em andamento',
        message_type: 'system',
        read_by: [],
      })
    }
  } catch (_) { /* chat message is non-critical */ }

  console.log(`[asaas-webhook] Order ${orderId} marked as paid`)
}

async function handleSplitEvent(supabase: any, event: string, payment: any, additionalInfo: any, payload: any) {
  const paymentId = payment?.id || additionalInfo?.paymentId
  const splitId = additionalInfo?.splitId || payload?.split?.id || null
  if (!paymentId) throw new Error('Evento de split sem payment.id')
  const { data: applied, error } = await supabase.rpc('apply_provider_split_event', {
    p_provider_payment_id: paymentId,
    p_event_type: event,
    p_split_id: splitId,
    p_payload: payload,
  })
  if (error) throw error
  if (event !== 'PAYMENT_SPLIT_DONE') {
    const { data: admins } = await supabase.from('users').select('id').eq('user_type', 'admin')
    if (admins?.length) await supabase.from('notifications').insert(admins.map((admin: { id: string }) => ({
      user_id: admin.id,
      title: event === 'PAYMENT_SPLIT_DIVERGENCE_BLOCK' ? 'Divergencia de split Asaas' : 'Split cancelado por divergencia',
      message: `Pagamento ${paymentId}: conciliacao obrigatoria. Nenhum repasse foi marcado como liquidado.`,
      type: 'financial_reconciliation_required',
      data: { paymentId, splitId, event, applied },
    })))
  }
}

async function handlePaymentOverdue(supabase: any, payment: any) {
  const orderId = payment?.externalReference
  if (!orderId) return

  console.log(`[asaas-webhook] Payment overdue for order: ${orderId}`)

  await supabase
    .from('orders')
    .update({ 
      payment_status: 'overdue',
      updated_at: new Date().toISOString()
    })
    .eq('id', orderId)

  await supabase
    .from('payments')
    .update({ 
      status: 'failed',
      updated_at: new Date().toISOString()
    })
    .eq('gateway_payment_id', payment.id)
}

async function handlePaymentRefunded(supabase: any, payment: any) {
  const orderId = payment?.externalReference
  if (!orderId) return

  console.log(`[asaas-webhook] Payment refunded for order: ${orderId}`)

  await supabase
    .from('orders')
    .update({ 
      payment_status: 'refunded',
      status: 'cancelled',
      updated_at: new Date().toISOString()
    })
    .eq('id', orderId)

  await supabase
    .from('payments')
    .update({ 
      status: 'refunded',
      updated_at: new Date().toISOString()
    })
    .eq('gateway_payment_id', payment.id)
}

async function handlePaymentCancelled(supabase: any, payment: any) {
  const orderId = payment?.externalReference
  if (!orderId) return

  console.log(`[asaas-webhook] Payment cancelled for order: ${orderId}`)

  await supabase
    .from('orders')
    .update({ 
      payment_status: 'cancelled',
      status: 'cancelled',
      updated_at: new Date().toISOString()
    })
    .eq('id', orderId)

  await supabase
    .from('payments')
    .update({ 
      status: 'cancelled',
      updated_at: new Date().toISOString()
    })
    .eq('gateway_payment_id', payment.id)
}

async function handlePaymentCreated(supabase: any, payment: any) {
  const orderId = payment?.externalReference
  if (!orderId) return

  console.log(`[asaas-webhook] Payment created for order: ${orderId}`)
  
  // Atualizar status do pagamento na tabela payments
  await supabase
    .from('payments')
    .update({ 
      status: 'pending',
      updated_at: new Date().toISOString()
    })
    .eq('gateway_payment_id', payment.id)
    .eq('status', 'pending')
}

async function handlePaymentVoided(supabase: any, payment: any) {
  const orderId = payment?.externalReference
  if (!orderId) return

  console.log(`[asaas-webhook] Payment voided for order: ${orderId}`)

  await supabase
    .from('orders')
    .update({ 
      payment_status: 'cancelled',
      status: 'cancelled',
      updated_at: new Date().toISOString()
    })
    .eq('id', orderId)
}

async function handleSubscriptionCreated(supabase: any, subscription: any) {
  console.log(`[asaas-webhook] Subscription created: ${subscription?.id}`)
  // Implementar lógica de assinatura se necessário
}

async function handleSubscriptionUpdated(supabase: any, subscription: any) {
  console.log(`[asaas-webhook] Subscription updated: ${subscription?.id}`)
}

async function handleSubscriptionCancelled(supabase: any, subscription: any) {
  console.log(`[asaas-webhook] Subscription cancelled: ${subscription?.id}`)
}

async function handleTransferCreated(supabase: any, transfer: any) {
  console.log(`[asaas-webhook] Transfer created: ${transfer?.id}`)
  if (!transfer?.id) return
  // Um webhook CREATED atrasado nunca pode regredir processing/completed.
  await supabase.from('withdrawals').update({
    provider_status: String(transfer?.status || 'CREATED').toUpperCase(),
    provider_last_synced_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('gateway_transfer_id', transfer.id).in('status', ['pending', 'approved', 'processing', 'awaiting_authorization'])
}

async function handleTransferConfirmed(supabase: any, transfer: any) {
  console.log(`[asaas-webhook] Transfer confirmed: ${transfer?.id}`)

  if (!transfer?.id) return

  const { data: withdrawal } = await supabase
    .from('withdrawals')
    .select('id, user_id, amount')
    .eq('gateway_transfer_id', transfer.id)
    .maybeSingle()

  await supabase
    .from('withdrawals')
    .update({
      status: 'completed',
      provider_status: String(transfer?.status || 'DONE').toUpperCase(),
      provider_last_synced_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('gateway_transfer_id', transfer.id)

  // Notificar usuário
  if (withdrawal?.user_id) {
    await supabase.from('notifications').insert({
      user_id: withdrawal.user_id,
      title: '✅ Saque confirmado!',
      message: `Seu saque de R$ ${Number(withdrawal.amount).toFixed(2)} foi transferido com sucesso via PIX.`,
      type: 'withdrawal_completed',
      data: { withdrawal_id: withdrawal.id },
    })
  }
}

async function handleTransferFailed(supabase: any, transfer: any) {
  console.log(`[asaas-webhook] Transfer failed: ${transfer?.id}`)

  if (!transfer?.id) return

  const { data: withdrawal } = await supabase
    .from('withdrawals')
    .select('id, user_id, amount, wallet_id')
    .eq('gateway_transfer_id', transfer.id)
    .maybeSingle()

  if (!withdrawal) return

  // Atomico e idempotente. Para loja/subconta nao cria saldo local ficticio.
  await supabase.rpc('refund_withdrawal_once', { p_withdrawal_id: withdrawal.id })

  await supabase
    .from('withdrawals')
    .update({
      status: 'failed',
      provider_status: String(transfer?.status || 'FAILED').toUpperCase(),
      provider_last_synced_at: new Date().toISOString(),
      failure_reason: transfer?.failureReason || 'Transferência recusada pelo Asaas',
      updated_at: new Date().toISOString(),
    })
    .eq('gateway_transfer_id', transfer.id)

  // Notificar usuário
  await supabase.from('notifications').insert({
    user_id: withdrawal.user_id,
    title: '❌ Saque não processado',
    message: `Seu saque de R$ ${Number(withdrawal.amount).toFixed(2)} não pôde ser processado. O valor foi devolvido à sua carteira.`,
    type: 'withdrawal_failed',
    data: { withdrawal_id: withdrawal.id, reason: transfer?.failureReason },
  })
}

async function handleCourierPayoutTransfer(
  supabase: any,
  transfer: any,
  status: 'PENDING' | 'DONE' | 'FAILED' | 'CANCELLED',
) {
  const transferId = transfer?.id
  const externalReference = transfer?.externalReference
  if (!transferId && !externalReference) return

  let query = supabase.from('courier_payouts').select('*')
  query = externalReference
    ? query.eq('external_reference', externalReference)
    : query.eq('provider_transfer_id', transferId)
  const { data: payout, error: lookupError } = await query.maybeSingle()
  if (lookupError) throw lookupError
  if (!payout) return

  // Estados terminais nunca regridem por causa de webhook atrasado.
  if (['DONE', 'CANCELLED'].includes(payout.status) && payout.status !== status) return

  const { error: updateError } = await supabase.from('courier_payouts').update({
    status,
    provider_status: transfer?.status ?? status,
    provider_transfer_id: transferId ?? payout.provider_transfer_id,
    failure_reason: status === 'FAILED' ? (transfer?.failureReason ?? 'TRANSFER_FAILED') : null,
    paid_at: status === 'DONE' ? new Date().toISOString() : payout.paid_at,
    updated_at: new Date().toISOString(),
  }).eq('id', payout.id)
  if (updateError) throw updateError

  if (status === 'DONE') {
    const { error: ledgerError } = await supabase.from('financial_ledger').insert({
      order_id: payout.order_id,
      payout_id: payout.id,
      entry_type: 'COURIER_PAYOUT_SETTLED',
      account_type: 'courier',
      account_reference: payout.courier_id,
      direction: 'CREDIT',
      amount: payout.amount,
      environment: payout.environment,
      correlation_id: payout.correlation_id,
      external_reference: payout.external_reference,
      metadata: { providerTransferId: transferId },
    })
    // Duplicatas sao esperadas em reentregas; outros erros devem retentar.
    if (ledgerError && ledgerError.code !== '23505') throw ledgerError
  }
}
