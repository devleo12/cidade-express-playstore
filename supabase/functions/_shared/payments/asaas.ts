import type { CreatePaymentInput, Money, PaymentProvider, ProviderEnvironment } from './provider.ts'

const BASE_URL: Record<ProviderEnvironment, string> = {
  sandbox: 'https://api-sandbox.asaas.com/v3',
  production: 'https://api.asaas.com/v3',
}

export class AsaasPaymentProvider implements PaymentProvider {
  constructor(private readonly apiKey: string, private readonly environment: ProviderEnvironment) {
    const expected = environment === 'sandbox' ? '$aact_hmlg_' : '$aact_prod_'
    if (!apiKey.startsWith(expected)) throw new Error('ASAAS_KEY_ENVIRONMENT_MISMATCH')
  }

  private async request(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const response = await fetch(`${BASE_URL[this.environment]}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'CidadeExpress/1.0',
        access_token: this.apiKey, ...(init.headers ?? {}) },
    })
    const data = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok) throw new Error(`ASAAS_HTTP_${response.status}`)
    return data
  }

  createAccount(input: Record<string, unknown>) { return this.request('/accounts', { method:'POST', body:JSON.stringify(input) }) }
  getAccountStatus() { return this.request('/myAccount/status') }
  createCustomer(input: Record<string, unknown>) { return this.request('/customers', { method:'POST', body:JSON.stringify(input) }) }
  createPayment(input: CreatePaymentInput) {
    const value = input.amount.cents / 100
    const splits = input.splits.map(s => ({ walletId:s.recipientId, fixedValue:s.amount.cents/100, externalReference:s.externalReference }))
    return this.request('/payments', { method:'POST', body:JSON.stringify({ customer:input.customerReference,
      billingType:input.billingType, value, dueDate:input.dueDate, externalReference:input.externalReference,
      description:input.description, splits }) })
  }
  getPayment(id: string) { return this.request(`/payments/${encodeURIComponent(id)}`) }
  getPixQrCode(id: string) { return this.request(`/payments/${encodeURIComponent(id)}/pixQrCode`) }
  refundPayment(id: string, cents?: number) { return this.request(`/payments/${encodeURIComponent(id)}/refund`,
    { method:'POST', body:JSON.stringify(cents ? { value:cents/100 } : {}) }) }
  createTransfer(recipientId: string, amount: Money, externalReference: string) {
    return this.request('/transfers', { method:'POST', body:JSON.stringify({ walletId:recipientId,
      value:amount.cents/100, externalReference }) })
  }
  getTransfer(id: string) { return this.request(`/transfers/${encodeURIComponent(id)}`) }
  releaseEscrow(id: string) { return this.request(`/escrow/${encodeURIComponent(id)}/finish`, { method:'POST' }) }
}

