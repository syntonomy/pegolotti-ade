import { randomUUID } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketResult } from '../../shared/pegolotti-basket'
import type { PegolottiBasketCartApplication } from '../../shared/pegolotti-basket-carts'
import type { SupplierDispatchOffer } from './supplier-adapter'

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
      expiresAt: Math.min(now + 10 * 60_000, commercial.validUntil ?? Infinity)
    }
  }
}

export type { BasketCartApplicationStore } from './basket-cart-application-store'
