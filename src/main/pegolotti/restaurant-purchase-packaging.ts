import type { PegolottiOrderLine } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import { packagingEvidence } from './supplier-document-price-evidence'
import { cataloguePackQuantities } from './catalogue-pack-quantity'

import { purchasePackSize } from './purchase-pack-size'
export { purchasePackSize } from './purchase-pack-size'
type PurchasePacks = { document: string | null; catalogue: string | null }

export function packIdentity(pack: string | null): string | null {
  const { unit, amount, pieces } = purchasePackSize(pack)
  return amount === null ? pack : JSON.stringify([unit, amount, pieces])
}

function trailingCount(name: string): number | null {
  const count = Number(/\bx\s*(\d{1,4})\s*$/i.exec(name)?.[1])
  return count > 0 ? count : null
}

export function catalogueStorePackQuantity(
  offer: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit
): number | null {
  if (offer.measurements?.some(({ status }) => status === 'conflict')) {
    return null
  }
  const analysis = cataloguePackQuantities(offer)
  if (analysis.conflict) {
    return null
  }
  const packaging = packagingEvidence(offer.packaging ?? '')
  const sellerPack = purchasePackSize(packaging)
  const titlePack = packagingEvidence(offer.name)
  const singlePiece = sellerPack.unit === 'piece' && sellerPack.amount === 1
  const count = singlePiece ? trailingCount(offer.name) : null
  if (count && unit === 'piece') {
    return count
  }
  if (!(singlePiece && titlePack) && (offer.format || offer.packaging || analysis.quantity)) {
    return analysis.quantity?.unit === unit ? analysis.quantity.amount : null
  }
  const pack = purchasePackSize(singlePiece ? (titlePack ?? packaging) : (packaging ?? titlePack))
  return pack.unit === unit && (unit !== 'piece' || Number.isInteger(pack.amount))
    ? pack.amount
    : null
}

/** A pack size read from the listing's title, offered for the owner to confirm and never applied. */
export function suggestedStorePackQuantity(
  offer: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit
): number | null {
  const stated = catalogueStorePackQuantity(offer, unit)
  const title = purchasePackSize(packagingEvidence(offer.name))
  if (stated || title.unit !== unit || title.amount === null) {
    return stated
  }
  const lots = offer.identity?.containedUnits
  return lots && lots !== title.pieces
    ? Math.round(title.amount * lots * 1_000_000) / 1_000_000
    : title.amount
}

/** The pack size a listing states on its own: a title of several pieces needs its sale unit known. */
export function statedStorePackQuantity(
  offer: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit
): number | null {
  const pieces = purchasePackSize(packagingEvidence(offer.name)).pieces
  const saleUnitKnown = Boolean(offer.unit?.trim()) || offer.priceBasis != null
  return pieces === 1 || saleUnitKnown
    ? suggestedStorePackQuantity(offer, unit)
    : catalogueStorePackQuantity(offer, unit)
}

export function restaurantPurchasePacks(
  line: PegolottiOrderLine,
  offer: PegolottiCatalogueProduct | null
): PurchasePacks {
  const document = packagingEvidence(line.name)
  const content = offer && packagingEvidence(offer.name)
  const packaging = offer && packagingEvidence(offer.packaging ?? '')
  const sellerPack = purchasePackSize(packaging)
  if (!offer || sellerPack.unit !== 'piece' || sellerPack.amount === null) {
    return { document, catalogue: packaging ?? content }
  }
  if (
    document &&
    trailingCount(line.name) === sellerPack.amount &&
    trailingCount(offer.name) === sellerPack.amount &&
    packIdentity(document) === packIdentity(content)
  ) {
    return { document: packaging, catalogue: packaging }
  }
  const contentSize = purchasePackSize(content)
  if (
    sellerPack.amount > 1 &&
    document &&
    content &&
    contentSize.unit !== 'piece' &&
    contentSize.pieces === 1 &&
    packIdentity(document) === packIdentity(content) &&
    Number(line.printedPackQuantity?.replace(',', '.')) === sellerPack.amount
  ) {
    const combined = `${sellerPack.amount}x${content}`
    return { document: combined, catalogue: combined }
  }
  return { document, catalogue: packaging ?? content }
}
