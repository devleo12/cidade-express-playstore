import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

const API_BASE = 'https://api.abacatepay.com/v2'
const encoder = new TextEncoder()
// Chave pública global publicada pela AbacatePay para validar a integridade
// HMAC. Pode ser sobrescrita por secret para permitir rotação imediata.
const ABACATEPAY_OFFICIAL_HMAC_KEY = 't9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function digestHex(raw: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(raw))))
    .map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function constantTimeEqual(a: string, b: string) {
  const left = encoder.encode(a); const right = encoder.encode(b)
  if (left.length !== right.length) return false
  let diff = 0
  for (let index = 0; index < left.length; index++) diff |= left[index] ^ right[index]
  return diff === 0
}

async function validHmac(raw: string, signature: string, key: string) {
  const cryptoKey = await crypto.subtle.importKey('raw', encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(raw)))
  const expected = btoa(String.fromCharCode(...bytes))
  return constantTimeEqual(expected, signature)
}

function decodeBase64(value: string) {
  try {
    const decoded = atob(value)
    return Uint8Array.from(decoded, char => char.charCodeAt(0))
  } catch {
    return null
  }
}

async function validStandardWebhook(
  raw: string,
  webhookId: string,
  webhookTimestamp: string,
  webhookSignature: string,
  secret: string,
) {
  if (!secret.startsWith('whsec_') || webhookId.includes('.') || !/^\d+$/.test(webhookTimestamp)) return false
  const timestamp = Number(webhookTimestamp)
  if (!Number.isSafeInteger(timestamp) || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300) return false
  const secretBytes = decodeBase64(secret.slice('whsec_'.length))
  if (!secretBytes?.length) return false
  const cryptoKey = await crypto.subtle.importKey('raw', secretBytes,
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signedContent = `${webhookId}.${webhookTimestamp}.${raw}`
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(signedContent)))
  const expected = btoa(String.fromCharCode(...bytes))
  return webhookSignature.split(' ').some(candidate => {
    const [version, signature] = candidate.split(',', 2)
    return version === 'v1' && Boolean(signature) && constantTimeEqual(expected, signature)
  })
}

serve(async req => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const webhookSecret = Deno.env.get('ABACATEPAY_WEBHOOK_SECRET') || ''
  const hmacKey = Deno.env.get('ABACATEPAY_WEBHOOK_HMAC_KEY') || ABACATEPAY_OFFICIAL_HMAC_KEY
  const apiKey = Deno.env.get('ABACATEPAY_API_KEY') || ''
  const suppliedSecret = new URL(req.url).searchParams.get('webhookSecret') || ''
  const raw = await req.text()
  if (!webhookSecret || !hmacKey || !apiKey) return json({ error: 'Integration not configured' }, 503)

  const legacySignature = req.headers.get('X-Webhook-Signature') || ''
  const standardId = req.headers.get('webhook-id') || ''
  const standardTimestamp = req.headers.get('webhook-timestamp') || ''
  const standardSignature = req.headers.get('webhook-signature') || ''
  const usesStandardWebhooks = Boolean(standardId || standardTimestamp || standardSignature)
  const authenticated = usesStandardWebhooks
    ? await validStandardWebhook(raw, standardId, standardTimestamp, standardSignature, webhookSecret)
    : Boolean(legacySignature && constantTimeEqual(suppliedSecret, webhookSecret) &&
      await validHmac(raw, legacySignature, hmacKey))
  if (!authenticated) return json({ error: 'Invalid signature' }, 401)

  let payload: Record<string, any>
  try { payload = JSON.parse(raw) } catch { return json({ error: 'Invalid JSON' }, 400) }
  if (standardId && payload.id && standardId !== String(payload.id)) return json({ error: 'Invalid event id' }, 400)
  const eventId = String(payload.id || standardId || '')
  const eventType = String(payload.event || '')
  const environment = payload.devMode === true ? 'sandbox' : 'production'
  if (!eventId || !eventType) return json({ error: 'Invalid event' }, 400)

  const providerPaymentId = String(payload.data?.transparent?.id || payload.data?.id || payload.data?.payment?.id || payload.data?.checkout?.id || '')
  const db = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '')
  const { error: eventInsertError } = await db.from('provider_webhook_events').insert({
    provider: 'abacatepay', environment, provider_event_id: eventId, event_type: eventType,
    resource_id: providerPaymentId || null, payload, payload_hash: await digestHex(raw),
    status: 'PENDING', attempts: 1,
  })
  if (eventInsertError?.code === '23505') {
    const { data: existing, error: existingError } = await db.from('provider_webhook_events')
      .select('status,attempts').eq('provider', 'abacatepay').eq('provider_event_id', eventId).single()
    if (existingError) return json({ error: 'Event persistence failed' }, 500)
    if (existing.status === 'DONE') return json({ ok: true, duplicate: true })
    if (existing.status === 'PENDING') return json({ error: 'Event already processing' }, 409)
    const { error: retryError } = await db.from('provider_webhook_events').update({
      status: 'PENDING', attempts: Number(existing.attempts || 1) + 1,
      error_code: null, last_error: null, processed_at: null,
    }).eq('provider', 'abacatepay').eq('provider_event_id', eventId)
    if (retryError) return json({ error: 'Event retry persistence failed' }, 500)
  }
  if (eventInsertError && eventInsertError.code !== '23505') return json({ error: 'Event persistence failed' }, 500)

  try {
    if (!providerPaymentId || !eventType.startsWith('transparent.')) {
      await db.from('provider_webhook_events').update({ status: 'DONE', processed_at: new Date().toISOString() })
        .eq('provider', 'abacatepay').eq('provider_event_id', eventId)
      return json({ ok: true, ignored: true })
    }

    // The webhook is only a signal. Confirm the current state server-to-server.
    const remoteResponse = await fetch(`${API_BASE}/transparents/check?id=${encodeURIComponent(providerPaymentId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    })
    const remoteEnvelope = await remoteResponse.json().catch(() => ({}))
    if (!remoteResponse.ok || remoteEnvelope?.success !== true) throw new Error(`REMOTE_CONFIRMATION_${remoteResponse.status}`)
    const remote = remoteEnvelope.data || {}
    const { data: payment, error: paymentError } = await db.from('payments')
      .select('id,order_id,amount,correlation_id,status,payment_method').eq('gateway', 'abacatepay')
      .eq('gateway_payment_id', providerPaymentId).maybeSingle()
    if (paymentError) throw paymentError
    if (!payment) {
      await db.from('provider_webhook_events').update({ status: 'BLOCKED', error_code: 'PAYMENT_NOT_FOUND' })
        .eq('provider', 'abacatepay').eq('provider_event_id', eventId)
      return json({ error: 'Payment not found' }, 500)
    }

    const isPaid = eventType === 'transparent.completed' && remote.status === 'PAID'
    const signedCharge=payload.data?.transparent || {};
    if(String(signedCharge.id || '')!==providerPaymentId ||
       !Number.isSafeInteger(Number(signedCharge.amount)) ||
       Number(signedCharge.amount)!==Math.round(Number(payment.amount)*100) ||
       String(signedCharge.externalId || '')!==String(payment.order_id) ||
       signedCharge.devMode!==false || (isPaid && signedCharge.status!=='PAID'))
      throw new Error('SIGNED_PROVIDER_ID_AMOUNT_OR_ORDER_MISMATCH');
    if (remote.devMode === true && environment === 'production') throw new Error('PRODUCTION_SANDBOX_MISMATCH')
    const isReversal = ['transparent.refunded', 'transparent.disputed', 'transparent.lost'].includes(eventType)
    if (!isPaid && !isReversal) throw new Error('WEBHOOK_STATE_NOT_CONFIRMED')
    // Pix: confirmar pagamento, pedido e lançamentos em UMA transação, sem crédito duplo.
    if (isPaid && String(payment.payment_method || '').toUpperCase() === 'PIX') {
      const {data:finalized,error:finalizeError}=await db.rpc('ce_finalize_abacate_signed_pix_payment',{p_provider_event_id:eventId})
      if(finalizeError || finalized?.success!==true) throw new Error('ATOMIC_PAYMENT_FINALIZATION_FAILED')
      return json({ok:true,confirmed:true})
    }
    const normalized = isPaid ? 'RECEIVED' : eventType === 'transparent.refunded' ? 'REFUNDED' : 'CHARGEBACK'
    const localStatus = isPaid ? 'confirmed' : eventType === 'transparent.refunded' ? 'refunded' : 'chargeback'
    const { error: updateError } = await db.from('payments').update({
      status: localStatus, normalized_status: normalized, provider_status: remote.status || eventType,
    }).eq('id', payment.id)
    if (updateError) throw updateError

    const direction = isPaid ? 'CREDIT' : 'DEBIT'
    const entryType = isPaid ? 'PAYMENT_RECEIVED' : eventType.toUpperCase().replace('.', '_')
    const { error: ledgerError } = await db.from('financial_ledger').insert({
      order_id: payment.order_id, payment_id: payment.id, entry_type: entryType,
      account_type: 'platform', direction, amount: payment.amount, environment,
      correlation_id: payment.correlation_id, external_reference: `abacatepay:${eventId}`,
      metadata: { provider: 'abacatepay', providerPaymentId, eventType },
    })
    if (ledgerError && ledgerError.code !== '23505') throw ledgerError
    if (isPaid) {
      const { error: orderError } = await db.from('orders').update({ status: 'paid', payment_status: 'paid' })
        .eq('id', payment.order_id).neq('payment_status', 'paid')
      if (orderError) throw orderError
    }
    await db.from('provider_webhook_events').update({ status: 'DONE', processed_at: new Date().toISOString() })
      .eq('provider', 'abacatepay').eq('provider_event_id', eventId)
    return json({ ok: true })
  } catch (error) {
    const code = error instanceof Error ? error.message.slice(0, 120) : 'UNKNOWN'
    await db.from('provider_webhook_events').update({ status: 'FAILED', error_code: code, last_error: code })
      .eq('provider', 'abacatepay').eq('provider_event_id', eventId)
    return json({ error: 'Processing failed' }, 500)
  }
})
