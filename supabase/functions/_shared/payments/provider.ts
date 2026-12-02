export type ProviderEnvironment = 'sandbox' | 'production'

export interface Money { currency: 'BRL'; cents: number }
export interface ProviderReference { provider: string; environment: ProviderEnvironment; id: string }
export interface SplitInput { recipientId: string; amount: Money; externalReference: string }

export interface CreatePaymentInput {
  customerReference: string
  billingType: 'PIX' | 'CREDIT_CARD'
  amount: Money
  dueDate: string
  externalReference: string
  description?: string
  splits: SplitInput[]
}

export interface PaymentProvider {
  createAccount(input: Record<string, unknown>): Promise<Record<string, unknown>>
  getAccountStatus(): Promise<Record<string, unknown>>
  createCustomer(input: Record<string, unknown>): Promise<Record<string, unknown>>
  createPayment(input: CreatePaymentInput): Promise<Record<string, unknown>>
  getPayment(id: string): Promise<Record<string, unknown>>
  getPixQrCode(id: string): Promise<Record<string, unknown>>
  refundPayment(id: string, cents?: number): Promise<Record<string, unknown>>
  createTransfer(recipientId: string, amount: Money, externalReference: string): Promise<Record<string, unknown>>
  getTransfer(id: string): Promise<Record<string, unknown>>
  releaseEscrow(id: string): Promise<Record<string, unknown>>
}

