import type { PegolottiCatalogueProduct } from './pegolotti-catalogue'
import type { PegolottiStoreOfferLink } from './pegolotti-restaurant-store'

function packMeasurementSignature(product: PegolottiCatalogueProduct): string {
  return JSON.stringify(
    (product.measurements ?? [])
      .filter(({ status }) => status !== 'unknown')
      .map(({ key, status, value }) => [key, status, value])
  )
}

export function isSameStoreOfferPackaging(
  offer: PegolottiCatalogueProduct,
  previous: PegolottiCatalogueProduct
): boolean {
  return (
    (offer.packaging ?? null) === (previous.packaging ?? null) &&
    (offer.format ?? null) === (previous.format ?? null) &&
    (offer.unit ?? null) === (previous.unit ?? null) &&
    (offer.variant ?? null) === (previous.variant ?? null) &&
    packMeasurementSignature(offer) === packMeasurementSignature(previous)
  )
}

export function confirmedStorePackQuantity(
  link: PegolottiStoreOfferLink,
  product: PegolottiCatalogueProduct | null
): number | null {
  const { quantityPerPack } = link
  return link.endedAt === null &&
    link.offer &&
    product &&
    product.supplierId === link.supplierId &&
    product.id === link.supplierProductId &&
    !product.measurements?.some(({ status }) => status === 'conflict') &&
    !product.qualityIssues?.some(({ code }) => code === 'pack-quantity-conflict') &&
    !link.packagingChanged &&
    isSameStoreOfferPackaging(product, link.offerWhenLinked) &&
    (product.minQuantity ?? 1) === 1 &&
    (product.quantityStep ?? 1) === 1 &&
    quantityPerPack !== null &&
    Number.isFinite(quantityPerPack) &&
    quantityPerPack > 0
    ? quantityPerPack
    : null
}
