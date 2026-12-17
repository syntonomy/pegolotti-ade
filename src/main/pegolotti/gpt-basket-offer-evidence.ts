import type { PegolottiStoreProduct } from '../../shared/pegolotti-restaurant-store'
import { dispatchObservedDay } from './gpt-basket-result'
import type { GptDispatchOffer } from './gpt-dispatch/engine'
import type { SupplierDispatchOffer } from './supplier-adapter'

const dayMs = 86_400_000

function missingPriceContext(fact: SupplierDispatchOffer) {
  const { product } = fact
  if (
    (product.priceBasis != null && product.priceBasis !== 'pack') ||
    (fact.fulfillment != null &&
      product.fulfillment != null &&
      fact.fulfillment !== product.fulfillment)
  ) {
    return {
      missing: ['tarif par colis pour le mode de retrait ou de livraison'],
      cause: 'offer' as const
    }
  }
  if (
    fact.fulfillment == null &&
    product.fulfillment == null &&
    new Set(product.prices?.map((price) => price.fulfillment)).size > 1
  ) {
    return { missing: ['mode de retrait ou de livraison du tarif'], cause: 'fulfillment' as const }
  }
  return undefined
}

function businessDay(asOf: string, date: string | null, kind: 'floor' | 'ceil' | 'exact') {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return null
  }
  const time = Date.parse(date)
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) {
    return null
  }
  const start = Date.parse(asOf)
  const distance = (time - start) / dayMs
  if (distance < 0 || distance > 36_500) {
    return null
  }
  const weekday = new Date(time).getUTCDay()
  const weekend = weekday === 0 || weekday === 6
  if (weekend && kind === 'exact' && distance !== 0) {
    return null
  }
  const rest = distance % 7
  let count = Math.floor(distance / 7) * 5
  for (let index = 1; index <= rest; index++) {
    const day = new Date(start + index * dayMs).getUTCDay()
    count += day === 0 || day === 6 ? 0 : 1
  }
  return count + (weekend && kind === 'ceil' && distance !== 0 ? 1 : 0)
}

export function readCurrentDispatchOffer(
  offerId: string,
  packQuantity: number,
  packUnit: PegolottiStoreProduct['unit'],
  fact: SupplierDispatchOffer,
  asOf: string,
  allowCurrentPriceOnly = false
):
  | { offer: GptDispatchOffer; currentPriceOnly: boolean }
  | { missing: string[]; cause: 'offer' | 'availability' | 'fulfillment' } {
  const { product, vatRate, stockPacks } = fact
  const { amountCents, taxBasis } = product
  if (dispatchObservedDay(product.observedAt) !== asOf) {
    return { missing: ['confirmation du jour'], cause: 'offer' }
  }
  if (fact.purchaseModeUnconfirmed) {
    return { missing: ['mode de retrait ou de livraison'], cause: 'fulfillment' }
  }
  const missingContext = missingPriceContext(fact)
  if (missingContext) {
    return missingContext
  }
  const availableDay = businessDay(asOf, fact.availableOn, 'ceil')
  const currentPriceOnly =
    allowCurrentPriceOnly &&
    availableDay === 0 &&
    fact.deliveryOn === null &&
    fact.validThrough === null &&
    (fact.fulfillment == null || fact.catalogueReading === true) &&
    !fact.datedDeliveryPrice
  const deliveryDay = currentPriceOnly ? 0 : businessDay(asOf, fact.deliveryOn, 'exact')
  const datedDeliveryDay =
    fact.fulfillment === 'delivery' &&
    fact.datedDeliveryPrice?.date === fact.deliveryOn &&
    product.promotion !== 'active'
      ? deliveryDay
      : null
  const validUntilDay =
    fact.validThrough !== null
      ? businessDay(asOf, fact.validThrough, 'floor')
      : (datedDeliveryDay ??
        (currentPriceOnly || (deliveryDay === 0 && product.promotion === 'inactive') ? 0 : null))
  const price =
    amountCents != null && Number.isSafeInteger(amountCents) && amountCents >= 0
      ? amountCents / 100
      : null
  const tax =
    vatRate != null && Number.isFinite(vatRate) && vatRate >= 0 && vatRate <= 100 ? vatRate : null
  const stock =
    stockPacks != null && Number.isSafeInteger(stockPacks) && stockPacks >= 0 ? stockPacks : null
  const available = product.availability === 'available' ? availableDay : null
  const delivery =
    deliveryDay !== null && available !== null && deliveryDay >= available
      ? deliveryDay - available
      : null
  // An HT price prices the basket without its VAT rate; the line shows the rate is still to confirm.
  const taxMissing = tax === null && taxBasis !== 'HT'
  if (
    price === null ||
    !taxBasis ||
    taxMissing ||
    stock === null ||
    available === null ||
    delivery === null ||
    validUntilDay === null
  ) {
    return {
      cause: stock === null || available === null ? 'availability' : 'offer',
      missing: [
        price === null || !taxBasis ? 'tarif par colis' : '',
        taxMissing ? 'TVA' : '',
        stock === null ? 'stock en colis' : '',
        available === null ? 'disponibilité' : '',
        deliveryDay === null || (available !== null && delivery === null)
          ? 'date de réception'
          : '',
        validUntilDay === null ? 'validité du tarif' : ''
      ].filter(Boolean)
    }
  }
  return {
    currentPriceOnly,
    offer: {
      id: offerId,
      supplierId: product.supplierId,
      productKey: offerId,
      stockKey: offerId,
      name: product.name,
      sku: product.reference?.slice(0, 200) || product.id.slice(0, 200),
      supplierReference: product.reference || undefined,
      supplierProductId: product.id,
      packText: product.packaging ?? undefined,
      packQuantity,
      packUnit,
      price,
      priceBasis: 'pack',
      taxBasis,
      vatRate: tax,
      priceKind: 'current',
      availability: 'available',
      stock,
      availableDay: available,
      deliveryDays: delivery,
      validUntilDay,
      sourceDate: asOf,
      sourceText: product.sourceUrl ?? undefined
    }
  }
}

export function isCurrentDispatchOfferUnavailable(fact: SupplierDispatchOffer, asOf: string) {
  return (
    dispatchObservedDay(fact.product.observedAt) === asOf &&
    (fact.product.availability === 'unavailable' || fact.stockPacks === 0)
  )
}
