export type SplitGuardClassification =
  | 'MATCH'
  | 'MISMATCH'
  | 'UNKNOWN_REFERENCE'
  | 'DUPLICATE'
  | 'INVALID_DESTINATION'
  | 'INVALID_PAYLOAD'

export interface PaymentSplitPayload {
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

export interface ExpectedSplit {
  providerPaymentId: string
  orderId: string
  walletId: string
  amount: number
  externalReference: string
  providerSplitId?: string | null
}

export interface SplitGuardResult {
  classification: SplitGuardClassification
  reasons: string[]
  splitId: string | null
  paymentId: string | null
  receivedAmount: number | null
}

export function money(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const raw = String(value)
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null
  const parsed = Number(raw)
  return Number.isSafeInteger(Math.round(parsed * 100)) ? Math.round(parsed * 100) / 100 : null
}

export function validatePaymentSplit(
  split: PaymentSplitPayload | null,
  expected: ExpectedSplit | null,
  duplicate = false,
): SplitGuardResult {
  const splitId = typeof split?.id === 'string' && split.id ? split.id : null
  const paymentId = typeof split?.payment?.id === 'string' && split.payment.id ? split.payment.id : null
  const receivedAmount = money(split?.fixedValue ?? split?.totalValue)
  if (!splitId || !paymentId || receivedAmount === null) {
    return { classification: 'INVALID_PAYLOAD', reasons: ['Campos obrigatórios ausentes ou inválidos'], splitId, paymentId, receivedAmount }
  }
  if (duplicate) return { classification: 'DUPLICATE', reasons: [], splitId, paymentId, receivedAmount }
  if (!expected) return { classification: 'UNKNOWN_REFERENCE', reasons: ['Pagamento sem alocação financeira local'], splitId, paymentId, receivedAmount }

  const walletId = typeof split.walletId === 'string' ? split.walletId : ''
  const destination = typeof split.destinationAccountId === 'string' ? split.destinationAccountId : ''
  if (walletId !== expected.walletId || (destination && destination !== expected.walletId)) {
    return { classification: 'INVALID_DESTINATION', reasons: ['Carteira ou conta favorecida divergente'], splitId, paymentId, receivedAmount }
  }

  const reasons: string[] = []
  if (paymentId !== expected.providerPaymentId) reasons.push('Pagamento divergente')
  if (Math.abs(receivedAmount - expected.amount) > 0.01) reasons.push('Valor divergente')
  if (split.externalReference !== expected.externalReference) reasons.push('Referência externa divergente')
  if (expected.providerSplitId && splitId !== expected.providerSplitId) reasons.push('Split divergente')
  return { classification: reasons.length ? 'MISMATCH' : 'MATCH', reasons, splitId, paymentId, receivedAmount }
}

export function publicAsaasUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && (url.hostname === 'asaas.com' || url.hostname.endsWith('.asaas.com'))
      ? url.toString() : null
  } catch { return null }
}
