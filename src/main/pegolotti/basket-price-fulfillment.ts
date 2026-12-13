import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiPriceFulfillment } from '../../shared/pegolotti-basket-preferences'
import type { SupplierDispatchOffer } from './supplier-adapter'

export type BasketPriceFulfillmentChoice = (
  product: Pick<PegolottiCatalogueProduct, 'supplierId' | 'id'>
) => PegolottiPriceFulfillment | undefined

export function hasDeliveryAndPickupPrices({
  fulfillment,
  prices
}: Pick<PegolottiCatalogueProduct, 'fulfillment' | 'prices'>): boolean {
  return fulfillment == null && new Set(prices?.map((price) => price.fulfillment)).size > 1
}

/** Prices a product listed with both a delivery and a pickup price at the chosen one. */
export function catalogueProductAtFulfillment(
  product: PegolottiCatalogueProduct,
  chosen: PegolottiPriceFulfillment | undefined
): PegolottiCatalogueProduct {
  const price =
    chosen && hasDeliveryAndPickupPrices(product)
      ? product.prices?.find((entry) => entry.fulfillment === chosen)
      : undefined
  return price
    ? {
        ...product,
        amountCents: price.amountCents,
        taxBasis: price.taxBasis ?? product.taxBasis,
        vatRate: price.vatRate ?? product.vatRate,
        priceBasis: price.priceBasis ?? product.priceBasis,
        fulfillment: price.fulfillment
      }
    : product
}

export function dispatchOfferAtFulfillment(
  offer: SupplierDispatchOffer,
  choose: BasketPriceFulfillmentChoice | undefined
): SupplierDispatchOffer {
  if (!choose || offer.fulfillment != null) {
    return offer
  }
  const product = catalogueProductAtFulfillment(offer.product, choose(offer.product))
  return product === offer.product || !product.fulfillment
    ? offer
    : { ...offer, product, priceFulfillment: product.fulfillment }
}

/** At confirmation, each line keeps the price basis it was calculated with. */
export function plannedPriceFulfillment(
  offers: readonly SupplierDispatchOffer[]
): BasketPriceFulfillmentChoice {
  return ({ supplierId, id }) =>
    offers.find(({ product }) => product.supplierId === supplierId && product.id === id)
      ?.priceFulfillment
}
