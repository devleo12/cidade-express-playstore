/**
 * Pix split allocation PREPARATION ONLY; not invoked by the production checkout.
 * The provider's Pix split credits registered subaccounts on payment confirmation;
 * the remainder is held by the platform, including a courier liability that MUST
 * later be paid by a separately authorized, idempotent payout workflow.
 * No false assumption is made that a courier is known when the order is placed.
 */
export interface PixSplitInput {
  chargedCents: number
  productsCents: number
  deliveryCents: number
  platformFeeBps: number
  processingFeeCents: number
  deliveryPayer: 'client' | 'company'
  storeSubAccountId: string
}
export interface PixSplitPlan {
  method: 'PIX'
  amount: number
  splits: { subAccountId: string; amount: number }[]
  platformCommissionCents: number
  courierLiabilityCents: number
  processingFeeReserveCents: number
  platformAvailableCents: number
  storeAmountCents: number
}
function cents(n: number, name: string): void {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`INVALID_${name}`)
}
export function planAbacatePixSplit(i: PixSplitInput): PixSplitPlan {
  for (const [k,v] of Object.entries({charged:i.chargedCents,products:i.productsCents,delivery:i.deliveryCents,fee:i.processingFeeCents,bps:i.platformFeeBps})) cents(v,k)
  if (!i.chargedCents || i.platformFeeBps > 10000 || !/^sacc_[a-zA-Z0-9]+$/.test(i.storeSubAccountId)) throw new Error('INVALID_PIX_SPLIT_CONFIGURATION')
  if (i.deliveryPayer !== 'client' && i.deliveryPayer !== 'company') throw new Error('INVALID_DELIVERY_PAYER')
  const commission = Math.round(i.productsCents * i.platformFeeBps/10000)
  const courierLiability = i.deliveryCents
  const storeAmount = i.productsCents - commission - (i.deliveryPayer === 'company' ? courierLiability : 0)
  if (!Number.isSafeInteger(storeAmount) || storeAmount < 1) throw new Error('STORE_SHARE_TOO_SMALL')
  const afterProviderFee = i.chargedCents - i.processingFeeCents
  if (storeAmount > afterProviderFee) throw new Error('PROVIDER_NET_INSUFFICIENT_FOR_SPLIT')
  const retained = afterProviderFee - storeAmount
  if (retained < commission + courierLiability) throw new Error('PROVIDER_NET_INSUFFICIENT_FOR_LIABILITIES')
  return {method:'PIX',amount:i.chargedCents,splits:[{subAccountId:i.storeSubAccountId,amount:storeAmount}],
    platformCommissionCents:commission,courierLiabilityCents:courierLiability,processingFeeReserveCents:i.processingFeeCents,
    platformAvailableCents:retained - courierLiability,storeAmountCents:storeAmount}
}
