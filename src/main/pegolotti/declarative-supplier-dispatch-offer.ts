import type * as z from 'zod'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import {
  declarativeSupplierProductUrl,
  declarativeSupplierPrices,
  type declarativeDispatchOffer
} from './declarative-supplier-payloads'
import { isSameStoreOfferPackaging } from '../../shared/pegolotti-store-offer-packaging'
import { readPegolottiCatalogueProduct } from './product-measurements'
import type { SupplierDispatchOffer } from './supplier-adapter'
import { resolveSupplierStockEvidence } from './supplier-stock-evidence'
import { gptDispatchCivilDate } from './gpt-dispatch/civil-date'

export function resolveCurrentDeclarativeOffer(
  origin: string,
  expected: PegolottiCatalogueProduct,
  offer: z.infer<typeof declarativeDispatchOffer>
): SupplierDispatchOffer {
  const { product, vatRate, stockPacks, availableOn, deliveryOn, validThrough } = offer
  if (
    (product.priceBasis != null && product.priceBasis !== 'pack') ||
    (offer.fulfillment != null &&
      product.fulfillment != null &&
      offer.fulfillment !== product.fulfillment)
  ) {
    throw new Error('Le tarif ne correspond pas au colis ou au mode de retrait annoncé.')
  }
  const normalized = readPegolottiCatalogueProduct(
    JSON.stringify({ ...product, supplierId: expected.supplierId })
  )
  const quotedUrl = declarativeSupplierProductUrl(origin, product.sourceUrl)
  if (
    normalized.id !== expected.id ||
    (normalized.reference ?? null) !== (expected.reference ?? null) ||
    (normalized.variantGroupId ?? null) !== (expected.variantGroupId ?? null) ||
    !isSameStoreOfferPackaging(normalized, expected) ||
    (product.sourceUrl != null && (!quotedUrl || quotedUrl !== expected.sourceUrl))
  ) {
    throw new Error('Le portail a renvoyé une référence ou un colisage différent du catalogue.')
  }
  const availability = product.availability ?? 'unknown'
  const stock = product.stockEvidence
    ? resolveSupplierStockEvidence(product.stockEvidence, availability, stockPacks ?? null)
    : { availability, stockPacks: stockPacks ?? null }
  return {
    product: {
      ...expected,
      observedAt: new Date().toISOString(),
      amountCents: product.amountCents ?? null,
      taxBasis: product.taxBasis ?? null,
      vatRate: product.vatRate ?? vatRate ?? null,
      priceBasis: 'pack',
      fulfillment: offer.fulfillment ?? product.fulfillment ?? null,
      prices: declarativeSupplierPrices(origin, product.prices),
      format: product.format,
      availability: stock.availability,
      stockEvidence: product.stockEvidence,
      promotion: product.promotion ?? null,
      promotionEvidence: undefined,
      minQuantity: product.minQuantity ?? expected.minQuantity,
      quantityStep: product.quantityStep ?? expected.quantityStep
    },
    vatRate: vatRate ?? product.vatRate ?? null,
    fulfillment: offer.fulfillment ?? product.fulfillment ?? null,
    stockPacks: stock.stockPacks,
    // A portal that sells the listing without dating it has it on offer today.
    availableOn:
      availableOn ??
      (stock.availability === 'available' && stock.stockPacks
        ? gptDispatchCivilDate(new Date())
        : null),
    deliveryOn: deliveryOn ?? null,
    validThrough: validThrough ?? null,
    ...(offer.purchaseModeUnconfirmed && { purchaseModeUnconfirmed: true })
  }
}
