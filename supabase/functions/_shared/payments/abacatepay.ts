import type { CreatePaymentInput, Money, PaymentProvider, ProviderEnvironment } from './provider.ts'

const BASE_URL = 'https://api.abacatepay.com/v2'

export class AbacatePayProvider implements PaymentProvider {
  constructor(private readonly apiKey: string, private readonly environment: ProviderEnvironment) {
    if (!apiKey.trim()) throw new Error('ABACATEPAY_API_KEY_MISSING')
  }

  private async request(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const response = await fetch(`${BASE_URL}${path}`, { ...init, headers: {
      Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })
    const envelope = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok || envelope.success === false) throw new Error(`ABACATEPAY_HTTP_${response.status}`)
    const data = envelope.data
    if (!data || typeof data !== 'object') throw new Error('ABACATEPAY_INVALID_RESPONSE')
    const record = data as Record<string, unknown>
    if (typeof record.devMode === 'boolean') {
      const expectedDevMode = this.environment === 'sandbox'
      if (record.devMode !== expectedDevMode) throw new Error('ABACATEPAY_KEY_ENVIRONMENT_MISMATCH')
    }
    return record
  }

  createAccount(input: Record<string, unknown>) {
    return this.request('/sub-accounts/create', { method: 'POST', body: JSON.stringify(input) })
  }
  getAccountStatus() { return this.request('/stores/get') }
  createCustomer(input: Record<string, unknown>) {
    return this.request('/customers/create', { method: 'POST', body: JSON.stringify(input) })
  }
  createPayment(input: CreatePaymentInput) {
    if (input.billingType !== 'PIX') throw new Error('ABACATEPAY_SPLIT_ONLY_SUPPORTED_FOR_PIX')
    const splits = input.splits.map(split => ({ subAccountId: split.recipientId, amount: split.amount.cents }))
    return this.request('/transparents/create', { method: 'POST', body: JSON.stringify({ method: 'PIX', data: {
      amount: input.amount.cents, description: input.description, splits,
      metadata: { externalReference: input.externalReference },
    } }) })
  }
  getPayment(id: string) {
    return this.request(`/transparents/check?id=${encodeURIComponent(id)}`)
  }
  async getPixQrCode(id: string) {
    const payment = await this.getPayment(id)
    return { payload: payment.brCode, encodedImage: payment.brCodeBase64, expirationDate: payment.expiresAt }
  }
  refundPayment(id: string, cents?: number) {
    if (cents !== undefined) throw new Error('ABACATEPAY_PARTIAL_REFUND_UNSUPPORTED')
    return this.request('/transparents/refund', { method: 'POST', body: JSON.stringify({ id }) })
  }
  createTransfer(recipientId: string, amount: Money, externalReference: string) {
    return this.request('/sub-accounts/withdraw', { method: 'POST', body: JSON.stringify({
      id: recipientId, amount: amount.cents, externalId: externalReference,
    }) })
  }
  getTransfer(id: string) { return this.request(`/pix/get?id=${encodeURIComponent(id)}`) }
  releaseEscrow(_id: string): Promise<Record<string, unknown>> {
    return Promise.reject(new Error('ABACATEPAY_ESCROW_UNSUPPORTED'))
  }
}
