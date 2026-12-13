import { randomUUID } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketResult } from '../../shared/pegolotti-basket'
import type { PegolottiBasketCartApplication } from '../../shared/pegolotti-basket-carts'
import type { SupplierDispatchOffer } from './supplier-adapter'
import { gptDispatchCivilDate } from './gpt-dispatch/civil-date'

export type BasketCartTarget = PegolottiBasketCartApplication['confirmed'][number]
export type BasketCartQuote = Extract<PegolottiBasketResult, { lines: unknown }>
export type SavedBasketCartPlan = {
  id: string
  receiptId?: string
  result: BasketCartQuote
  offers: SupplierDispatchOffer[]
  commercialRevision: string
  expiresAt: number
  application: PegolottiBasketCartApplication | null
}

export type BasketCartCandidate = Omit<SavedBasketCartPlan, 'application' | 'receiptId'>

export function basketCartDispatchLines({ lines, cartUnavailableSuppliers }: BasketCartQuote) {
  return cartUnavailableSuppliers?.length
    ? lines.filter(({ supplierId }) => !cartUnavailableSuppliers.includes(supplierId))
    : lines
}

function hasApprovedOfferLinks({ lines }: BasketCartQuote): boolean {
  return lines.length > 0 && lines.every(({ storeOfferLinkId }) => Boolean(storeOfferLinkId))
}

// Offers are dated by the Paris civil day, so a plan holds until that day ends.
export function endOfBasketPlanDay(now: number): number {
  const today = gptDispatchCivilDate(new Date(now))
  const [year, month, day] = today.split('-').map(Number)
  // Paris midnight falls between 22:00 and 23:00 UTC of the previous day.
  let candidate = Date.UTC(year, month - 1, day + 1) - 2 * 3_600_000
  while (gptDispatchCivilDate(new Date(candidate)) === today) {
    candidate += 15 * 60_000
  }
  return candidate
}

export function canDispatchBasketCartPlan(plan: SavedBasketCartPlan): boolean {
  return (
    plan.expiresAt > Date.now() &&
    hasApprovedOfferLinks(plan.result) &&
    basketCartDispatchLines(plan.result).length > 0
  )
}

export function prepareBasketCartPlan(
  result: PegolottiBasketResult,
  offers: SupplierDispatchOffer[],
  commercial: { revision: string; validUntil?: number },
  cartAvailable: (supplierId: PegolottiLiveSupplierId) => boolean,
  orderPortalAvailable: (supplierId: PegolottiLiveSupplierId) => boolean
): { result: PegolottiBasketResult; plan?: BasketCartCandidate } {
  if (!('suppliers' in result) || result.engine?.source !== 'current') {
    return { result }
  }
  const unavailable = [...new Set(result.lines.map(({ supplierId }) => supplierId))].filter(
    (supplierId) => !cartAvailable(supplierId)
  )
  const quote = unavailable.length ? { ...result, cartUnavailableSuppliers: unavailable } : result
  if (
    !basketCartDispatchLines(quote).length ||
    unavailable.some((supplierId) => !orderPortalAvailable(supplierId))
  ) {
    return { result: quote }
  }
  const now = Date.now()
  if (!hasApprovedOfferLinks(quote) || (commercial.validUntil ?? Infinity) <= now) {
    return { result: quote }
  }
  return {
    result: quote,
    plan: {
      id: randomUUID(),
      result: quote,
      offers,
      commercialRevision: commercial.revision,
      expiresAt: Math.min(endOfBasketPlanDay(now), commercial.validUntil ?? Infinity)
    }
  }
}

export type { BasketCartApplicationStore } from './basket-cart-application-store'
