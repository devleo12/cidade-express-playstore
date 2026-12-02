export type RoutedProvider = 'asaas' | 'abacatepay'
export type RoutedMethod = 'PIX' | 'CREDIT_CARD' | 'BOLETO'

export interface ProviderFeeSchedule {
  provider: RoutedProvider
  method: RoutedMethod
  installments: number
  version: string
  fixedCents: number
  percentBps: number
  splitPerRecipientCents: number
  withdrawalCents: number
  transferCents: number
  refundCents: number
  receivableDays: number
  contracted: boolean
}

export interface ProviderEligibility {
  provider: RoutedProvider
  enabled: boolean
  operational: boolean
  storeEligible: boolean
  splitEnabled: boolean
  supportsMethod: boolean
  supportsDeferredCourierPayout: boolean
}

export interface PaymentRoutingContext {
  amountCents: number
  method: RoutedMethod
  installments: number
  splitRecipients: number
  courierRequired: boolean
  courierKnown: boolean
  schedules: ProviderFeeSchedule[]
  eligibility: ProviderEligibility[]
  multigatewayEnabled: boolean
  intelligentRoutingEnabled: boolean
  shadowMode: boolean
}

export interface ProviderQuote {
  provider: RoutedProvider
  eligible: boolean
  reasons: string[]
  feeVersion: string | null
  processingCents: number
  splitCents: number
  withdrawalCents: number
  transferCents: number
  totalCostCents: number | null
  netCents: number | null
}

export interface RoutingDecision {
  selectedProvider: RoutedProvider
  economicWinner: RoutedProvider
  shadowMode: boolean
  reason: string
  quotes: ProviderQuote[]
}

function nonNegativeInteger(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`INVALID_${label}`)
}

export function quoteProvider(
  context: PaymentRoutingContext,
  provider: RoutedProvider,
): ProviderQuote {
  nonNegativeInteger(context.amountCents, 'AMOUNT_CENTS')
  nonNegativeInteger(context.splitRecipients, 'SPLIT_RECIPIENTS')
  const reasons: string[] = []
  const eligibility = context.eligibility.find(item => item.provider === provider)
  const schedule = context.schedules.find(item => item.provider === provider
    && item.method === context.method && item.installments === context.installments)

  if (!context.multigatewayEnabled && provider !== 'asaas') reasons.push('MULTIGATEWAY_DISABLED')
  if (!eligibility?.enabled) reasons.push('PROVIDER_DISABLED')
  if (!eligibility?.operational) reasons.push('PROVIDER_UNAVAILABLE')
  if (!eligibility?.storeEligible) reasons.push('STORE_NOT_ELIGIBLE')
  if (!eligibility?.supportsMethod) reasons.push('METHOD_NOT_SUPPORTED')
  if (context.splitRecipients > 0 && !eligibility?.splitEnabled) reasons.push('SPLIT_NOT_ENABLED')
  if (context.courierRequired && !context.courierKnown && !eligibility?.supportsDeferredCourierPayout) {
    reasons.push('COURIER_UNKNOWN_AND_DEFERRED_PAYOUT_UNSUPPORTED')
  }
  if (!schedule) reasons.push('FEE_SCHEDULE_MISSING')
  if (schedule && !schedule.contracted) reasons.push('FEE_SCHEDULE_NOT_CONTRACTED')

  if (reasons.length || !schedule) {
    return { provider, eligible: false, reasons, feeVersion: schedule?.version ?? null,
      processingCents: 0, splitCents: 0, withdrawalCents: 0, transferCents: 0,
      totalCostCents: null, netCents: null }
  }

  for (const [label, value] of Object.entries({ FIXED_CENTS: schedule.fixedCents,
    PERCENT_BPS: schedule.percentBps, SPLIT_CENTS: schedule.splitPerRecipientCents,
    WITHDRAWAL_CENTS: schedule.withdrawalCents, TRANSFER_CENTS: schedule.transferCents })) {
    nonNegativeInteger(value, label)
  }
  const percentageCents = Math.ceil(context.amountCents * schedule.percentBps / 10_000)
  const processingCents = schedule.fixedCents + percentageCents
  const splitCents = schedule.splitPerRecipientCents * context.splitRecipients
  const withdrawalCents = schedule.withdrawalCents * context.splitRecipients
  const transferCents = context.courierRequired && !context.courierKnown ? schedule.transferCents : 0
  const totalCostCents = processingCents + splitCents + withdrawalCents + transferCents
  return { provider, eligible: true, reasons: [], feeVersion: schedule.version, processingCents,
    splitCents, withdrawalCents, transferCents, totalCostCents,
    netCents: context.amountCents - totalCostCents }
}

export function selectBestPaymentProvider(context: PaymentRoutingContext): RoutingDecision {
  if (!Number.isSafeInteger(context.installments) || context.installments < 1 || context.installments > 12) {
    throw new Error('INVALID_INSTALLMENTS')
  }
  const quotes = (['asaas', 'abacatepay'] as const).map(provider => quoteProvider(context, provider))
  const eligible = quotes.filter(q => q.eligible && q.totalCostCents !== null)
    .sort((a, b) => (a.totalCostCents! - b.totalCostCents!) || a.provider.localeCompare(b.provider))
  if (!eligible.length) throw new Error('NO_ELIGIBLE_PAYMENT_PROVIDER')
  const economicWinner = eligible[0].provider
  const mayRoute = context.multigatewayEnabled && context.intelligentRoutingEnabled && !context.shadowMode
  const selectedProvider = mayRoute ? economicWinner : 'asaas'
  const selectedIsEligible = quotes.some(q => q.provider === selectedProvider && q.eligible)
  if (!selectedIsEligible) throw new Error('DEFAULT_PROVIDER_NOT_ELIGIBLE')
  return { selectedProvider, economicWinner, shadowMode: !mayRoute,
    reason: mayRoute ? 'LOWEST_TOTAL_ELIGIBLE_COST' : 'SHADOW_MODE_ASAAS_PRESERVED', quotes }
}
