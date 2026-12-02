import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

// Esta funcao precisa ser autocontida: o deploy isolado pelo Dashboard envia
// apenas este diretorio e nao inclui ../_shared.
type PaymentSplitPayload = {
  id?: unknown
  status?: unknown
  payment?: { id?: unknown; externalReference?: unknown } | null
  walletId?: unknown
  fixedValue?: unknown
  totalValue?: unknown
  originAccountId?: unknown
  destinationAccountId?: unknown
  externalReference?: unknown
  cancellationReason?: unknown
}
type ExpectedSplit = {
  providerPaymentId: string
  orderId: string
  walletId: string
  amount: number
  externalReference: string
  providerSplitId?: string | null
}
type SplitGuardClassification = 'MATCH' | 'MISMATCH' | 'UNKNOWN_REFERENCE' | 'DUPLICATE' | 'INVALID_DESTINATION' | 'INVALID_PAYLOAD'

function splitMoney(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const raw = String(value)
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null
  const parsed = Number(raw)
  return Number.isSafeInteger(Math.round(parsed * 100)) ? Math.round(parsed * 100) / 100 : null
}

function validatePaymentSplit(split: PaymentSplitPayload | null, expected: ExpectedSplit | null) {
  const splitId = typeof split?.id === 'string' && split.id ? split.id : null
  const paymentId = typeof split?.payment?.id === 'string' && split.payment.id ? split.payment.id : null
  const receivedAmount = splitMoney(split?.fixedValue ?? split?.totalValue)
  if (!splitId || !paymentId || receivedAmount === null) {
    return { classification:'INVALID_PAYLOAD' as SplitGuardClassification, reasons:['Campos obrigatórios ausentes ou inválidos'], splitId, paymentId, receivedAmount }
  }
  if (!expected) return { classification:'UNKNOWN_REFERENCE' as SplitGuardClassification, reasons:['Pagamento sem alocação financeira local'], splitId, paymentId, receivedAmount }
  const validSplit = split as PaymentSplitPayload
  const walletId = typeof validSplit.walletId === 'string' ? validSplit.walletId : ''
  const destination = typeof validSplit.destinationAccountId === 'string' ? validSplit.destinationAccountId : ''
  if (walletId !== expected.walletId || (destination && destination !== expected.walletId)) {
    return { classification:'INVALID_DESTINATION' as SplitGuardClassification, reasons:['Carteira ou conta favorecida divergente'], splitId, paymentId, receivedAmount }
  }
  const reasons: string[] = []
  if (paymentId !== expected.providerPaymentId) reasons.push('Pagamento divergente')
  if (Math.abs(receivedAmount - expected.amount) > 0.01) reasons.push('Valor divergente')
  if (validSplit.externalReference !== expected.externalReference) reasons.push('Referência externa divergente')
  if (expected.providerSplitId && splitId !== expected.providerSplitId) reasons.push('Split divergente')
  return { classification:(reasons.length ? 'MISMATCH' : 'MATCH') as SplitGuardClassification, reasons, splitId, paymentId, receivedAmount }
}

type Decision = 'APPROVED' | 'REFUSED'
type OperationType = 'TRANSFER' | 'BILL' | 'PIX_QR_CODE' | 'MOBILE_PHONE_RECHARGE' | 'PIX_REFUND' | 'PAYMENT_SPLIT'

const supportedTypes = new Set<OperationType>([
  'TRANSFER', 'BILL', 'PIX_QR_CODE', 'MOBILE_PHONE_RECHARGE', 'PIX_REFUND', 'PAYMENT_SPLIT',
])

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

function secureEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left)
  const b = new TextEncoder().encode(right)
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

function cents(value: unknown): number | null {
  const raw = typeof value === 'number' ? value.toFixed(2) : String(value ?? '')
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null
  const [units, fraction = ''] = raw.split('.')
  const result = Number(units) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(result) ? result : null
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

function operation(body: Record<string, unknown>, type: OperationType): Record<string, unknown> | null {
  const key: Record<OperationType, string> = {
    TRANSFER: 'transfer', BILL: 'bill', PIX_QR_CODE: 'pixQrCode',
    MOBILE_PHONE_RECHARGE: 'mobilePhoneRecharge', PIX_REFUND: 'pixRefund', PAYMENT_SPLIT: 'paymentSplit',
  }
  const value = body[key[type]]
  return value && typeof value === 'object' ? value as Record<string, unknown> : null
}

serve(async (req) => {
  if (req.method !== 'POST') return json({ status: 'REFUSED', refuseReason: 'Método inválido' }, 405)

  const expectedToken = Deno.env.get('ASAAS_WITHDRAWAL_AUTH_TOKEN') ?? ''
  const receivedToken = req.headers.get('asaas-access-token') ?? ''
  if (!expectedToken || !receivedToken || !secureEqual(expectedToken, receivedToken)) {
    return json({ error: 'Unauthorized' }, 401)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  if (!supabaseUrl || !serviceKey) return json({ error: 'Service unavailable' }, 503)
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return json({ status:'REFUSED', refuseReason:'JSON inválido' }) }

  const type = body.type as OperationType
  if (!supportedTypes.has(type)) return json({ status:'REFUSED', refuseReason:'Tipo de operação não suportado' })
  const item = operation(body, type)
  if (type === 'PAYMENT_SPLIT') {
    const split = item as PaymentSplitPayload | null
    const splitId = typeof split?.id === 'string' ? split.id : ''
    const providerPaymentId = typeof split?.payment?.id === 'string' ? split.payment.id : ''
    const environment = Deno.env.get('ASAAS_ENVIRONMENT') === 'production' ? 'production' : 'sandbox'
    // Produção sempre bloqueia splits divergentes. Observação só pode ser
    // habilitada explicitamente fora de produção.
    const observationMode = environment !== 'production' &&
      Deno.env.get('ASAAS_SPLIT_GUARD_OBSERVE_ONLY') === 'true'
    const fingerprint = await sha256(JSON.stringify(body))

    if (splitId) {
      const { data: previous, error: previousError } = await db.from('payment_split_authorization_events')
        .select('*').eq('provider','asaas').eq('environment',environment)
        .eq('provider_split_id',splitId).maybeSingle()
      if (previousError) return json({ error:'Service unavailable' }, 503)
      if (previous) {
        const changed = previous.request_fingerprint !== fingerprint
        await db.from('payment_split_authorization_events').update({
          delivery_count:Number(previous.delivery_count)+1,
          last_seen_at:new Date().toISOString(),
          payload_mismatch_detected:previous.payload_mismatch_detected || changed,
          classification:changed ? 'MISMATCH' : previous.classification,
        }).eq('id',previous.id)
        // Em observacao, ate replay divergente e aprovado, mas fica registrado.
        const duplicateDecision = observationMode ? 'APPROVED' : (changed ? 'REFUSED' : previous.decision)
        return json({ status:duplicateDecision, ...(duplicateDecision === 'REFUSED' ? { refuseReason:'Reenvio divergente' } : {}) })
      }
    }

    let expected: ExpectedSplit | null = null
    let localPayment: { id:string; order_id:string; gateway_payment_id:string } | null = null
    let expectedAmount: number | null = null
    if (providerPaymentId) {
      const { data: payment } = await db.from('payments').select('id,order_id,gateway_payment_id')
        .eq('gateway_payment_id',providerPaymentId).maybeSingle()
      localPayment = payment
      if (payment) {
        const [{ data: allocation }, { data: order }] = await Promise.all([
          db.from('payment_allocations').select('company_split_actual,company_gross_expected,provider_split_id').eq('payment_id',payment.id).maybeSingle(),
          db.from('orders').select('company_id').eq('id',payment.order_id).maybeSingle(),
        ])
        if (allocation && order) {
          const { data: company } = await db.from('companies').select('owner_id').eq('id',order.company_id).maybeSingle()
          const { data: owner } = company?.owner_id
            ? await db.from('users').select('asaas_wallet_id').eq('id',company.owner_id).maybeSingle()
            : { data:null }
          expectedAmount = Number(allocation.company_split_actual ?? allocation.company_gross_expected)
          if (owner?.asaas_wallet_id && Number.isFinite(expectedAmount)) expected = {
            providerPaymentId,
            orderId:payment.order_id,
            walletId:owner.asaas_wallet_id,
            amount:expectedAmount,
            externalReference:`order:${payment.order_id}:company`,
            providerSplitId:allocation.provider_split_id,
          }
        }
      }
    }

    const result = validatePaymentSplit(split, expected)
    const decision: Decision = observationMode || result.classification === 'MATCH' ? 'APPROVED' : 'REFUSED'
    const summary = split ?? {}
    if (splitId) {
      const { error: auditError } = await db.from('payment_split_authorization_events').insert({
        provider:'asaas', environment, provider_split_id:splitId,
        provider_payment_id:providerPaymentId || null,
        payment_id:localPayment?.id ?? null, order_id:localPayment?.order_id ?? null,
        request_fingerprint:fingerprint, classification:result.classification, decision,
        observation_mode:observationMode, expected_amount:expectedAmount,
        received_amount:result.receivedAmount, expected_wallet_id:expected?.walletId ?? null,
        received_wallet_id:typeof summary.walletId === 'string' ? summary.walletId : null,
        origin_account_id:typeof summary.originAccountId === 'string' ? summary.originAccountId : null,
        destination_account_id:typeof summary.destinationAccountId === 'string' ? summary.destinationAccountId : null,
        external_reference:typeof summary.externalReference === 'string' ? summary.externalReference : null,
        provider_status:typeof summary.status === 'string' ? summary.status : null,
        reasons:result.reasons,
      })
      if (auditError) return json({ error:'Service unavailable' }, 503)
      if (result.classification !== 'MATCH') await db.from('financial_reconciliation_issues').upsert({
        payment_id:localPayment?.id ?? null, order_id:localPayment?.order_id ?? null,
        provider_split_id:splitId, issue_type:'SPLIT_AUTHORIZATION_MISMATCH',
        affected_participants:[{ type:'company', expectedAmount, expectedWalletId:expected?.walletId ?? null }],
        provider_payload:{ classification:result.classification, reasons:result.reasons },
      }, { onConflict:'issue_type,provider_split_id' })
    }
    return json({ status:decision, ...(decision === 'REFUSED' ? { refuseReason:'Split divergente dos registros internos' } : {}) })
  }
  const operationId = String(item?.id ?? '')
  const valueCents = cents(item?.value)
  if (!item || !operationId || valueCents === null || valueCents <= 0) {
    return json({ status:'REFUSED', refuseReason:'Operação incompleta ou inválida' })
  }

  const environment = Deno.env.get('ASAAS_ENVIRONMENT') === 'production' ? 'production' : 'sandbox'
  const fingerprint = await sha256(JSON.stringify(body))
  const { data: previous, error: previousError } = await db.from('withdrawal_authorization_events')
    .select('*').eq('provider','asaas').eq('environment',environment)
    .eq('operation_type',type).eq('provider_operation_id',operationId).maybeSingle()
  if (previousError) return json({ error:'Service unavailable' }, 503)
  if (previous) {
    const mismatch = previous.request_fingerprint !== fingerprint
    await db.from('withdrawal_authorization_events').update({
      delivery_count: Number(previous.delivery_count) + 1,
      last_seen_at: new Date().toISOString(),
      payload_mismatch_detected: previous.payload_mismatch_detected || mismatch,
    }).eq('id',previous.id)
    if (mismatch) return json({ status:'REFUSED', refuseReason:'Payload divergente em uma operação já validada' })
    return json({ status: previous.decision, ...(previous.decision === 'REFUSED' ? { refuseReason:previous.reason } : {}) })
  }

  let decision: Decision = 'REFUSED'
  let reason = 'Operação não encontrada nos registros internos'
  let matchedEntityType: string | null = null
  let matchedEntityId: string | null = null

  if (type === 'TRANSFER') {
    const { data: withdrawal } = await db.from('withdrawals').select('id,amount,status,gateway_transfer_id')
      .eq('gateway_transfer_id',operationId).in('status',['processing','approved']).maybeSingle()
    if (withdrawal && cents(withdrawal.amount) === valueCents) {
      decision='APPROVED'; reason='Transferência de saque interno reconhecida'
      matchedEntityType='withdrawal'; matchedEntityId=withdrawal.id
    } else {
      const { data: payout } = await db.from('courier_payouts')
        .select('id,amount,status,provider_transfer_id,environment')
        .eq('provider_transfer_id',operationId).eq('environment',environment)
        .in('status',['CREATED','PENDING','PROCESSING']).maybeSingle()
      if (payout && cents(payout.amount) === valueCents) {
        decision='APPROVED'; reason='Payout de entrega reconhecido'
        matchedEntityType='courier_payout'; matchedEntityId=payout.id
      }
    }
  } else if (type === 'PIX_REFUND') {
    const { data: refund } = await db.from('payment_refunds')
      .select('id,amount,status,provider_refund_id')
      .eq('provider_refund_id',operationId).in('status',['CREATED','PENDING','PROCESSING']).maybeSingle()
    if (refund && cents(refund.amount) === valueCents) {
      decision='APPROVED'; reason='Estorno Pix registrado internamente'
      matchedEntityType='payment_refund'; matchedEntityId=refund.id
    }
  } else {
    reason = `${type} não é originado pelo Cidade Express e foi bloqueado`
  }

  const payloadSummary = {
    id: operationId,
    value: valueCents / 100,
    status: item.status ?? null,
    operationType: item.operationType ?? null,
    externalReference: item.externalReference ?? null,
  }
  const { error: auditError } = await db.from('withdrawal_authorization_events').insert({
    provider:'asaas', environment, operation_type:type, provider_operation_id:operationId,
    request_fingerprint:fingerprint, decision, reason,
    matched_entity_type:matchedEntityType, matched_entity_id:matchedEntityId,
    amount:valueCents/100, payload_summary:payloadSummary,
  })
  if (auditError) return json({ error:'Service unavailable' }, 503)

  return json({ status:decision, ...(decision === 'REFUSED' ? { refuseReason:reason } : {}) })
})
