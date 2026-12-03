import type { PegolottiOrderLine } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import { foldCatalogueText } from './supplier-catalogue'
import { packagingEvidence } from './supplier-document-price-evidence'

const measureFactors = {
  kg: ['kg', 1],
  g: ['kg', 0.001],
  mg: ['kg', 0.000001],
  l: ['l', 1],
  dl: ['l', 0.1],
  cl: ['l', 0.01],
  ml: ['l', 0.001],
  pc: ['piece', 1]
} as const

type PurchasePacks = { document: string | null; catalogue: string | null }

export function purchasePackSize(pack: string | null): {
  unit: PegolottiStoreUnit
  amount: number | null
  pieces: number | null
} {
  const match = pack && /^([\dx.]+)(kg|mg|g|ml|cl|dl|l|pc)$/.exec(pack)
  if (!match) {
    return { unit: 'piece', amount: null, pieces: null }
  }
  const [unit, conversion] = measureFactors[match[2] as keyof typeof measureFactors]
  const [perPiece, ...groups] = match[1]!.split('x').map(Number).toReversed()
  const pieces = groups.reduce((product, value) => product * value, 1)
  const amount = Math.round((perPiece ?? 0) * conversion * pieces * 1_000_000) / 1_000_000
  return Number.isSafeInteger(pieces) && pieces > 0 && amount > 0 && amount <= 1_000_000
    ? { unit, amount, pieces }
    : { unit, amount: null, pieces: null }
}

export function packIdentity(pack: string | null): string | null {
  const { unit, amount, pieces } = purchasePackSize(pack)
  return amount === null ? pack : JSON.stringify([unit, amount, pieces])
}

function metroContainerPacks(
  line: PegolottiOrderLine,
  offer: PegolottiCatalogueProduct
): PurchasePacks {
  const name = foldCatalogueText(line.name).trim()
  const pieces =
    /^(?:bte\s+)?(\d{1,4})\s+(?:verres?|gob(?:elets?)?|doseurs?)\b/.exec(name)?.[1] ??
    /\bsac\s+poub\w*\b.*?\b(\d{1,4})\s*x\s*\d+\s*l\b/.exec(name)?.[1]
  const cataloguePieces = /\bx\s*(\d{1,4})\s*$/i.exec(offer.name)?.[1]
  return {
    document: pieces ? `${Number(pieces)}pc` : null,
    catalogue: cataloguePieces && pieces ? `${Number(cataloguePieces)}pc` : null
  }
}

function isBinBag(value: string): boolean {
  return /\bsacs?[\s-]+poubelle\b/i.test(value)
}

function isMetroCountedContainer(offer: PegolottiCatalogueProduct): boolean {
  return /\b(?:gobelet jetable|verseur et doseur|sac poubelle)\s*$/i.test(offer.category ?? '')
}

export function catalogueStorePackQuantity(
  offer: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit
): number | null {
  const packaging = packagingEvidence(offer.packaging ?? '')
  const sellerPack = purchasePackSize(packaging)
  if (
    offer.supplierId === 'metro' &&
    sellerPack.unit === 'piece' &&
    sellerPack.amount === 1 &&
    isMetroCountedContainer(offer)
  ) {
    const count = /\bx\s*(\d{1,4})\s*$/i.exec(offer.name)?.[1]
    return unit === 'piece' && count && Number(count) > 0 ? Number(count) : null
  }
  const useTitle =
    offer.supplierId === 'metro' && sellerPack.unit === 'piece' && sellerPack.amount === 1
  const titlePack = packagingEvidence(offer.name)
  const pack = purchasePackSize(useTitle ? (titlePack ?? packaging) : (packaging ?? titlePack))
  return pack.unit === unit && (unit !== 'piece' || Number.isInteger(pack.amount))
    ? pack.amount
    : null
}

export function restaurantPurchasePacks(
  line: PegolottiOrderLine,
  offer: PegolottiCatalogueProduct | null
): PurchasePacks {
  const document = packagingEvidence(line.name)
  const content = offer && packagingEvidence(offer.name)
  const packaging = offer && packagingEvidence(offer.packaging ?? '')
  const sellerPack = purchasePackSize(packaging)
  if (
    offer?.supplierId === 'halal-food-service' &&
    sellerPack.unit === 'piece' &&
    sellerPack.amount &&
    isBinBag(line.name) &&
    isBinBag(offer.name) &&
    document &&
    packIdentity(document) === packIdentity(content)
  ) {
    const count = (name: string) => Number(/\bx\s*(\d{1,4})\s*$/i.exec(name)?.[1])
    if (count(line.name) === sellerPack.amount && count(offer.name) === sellerPack.amount) {
      return { document: packaging, catalogue: packaging }
    }
  }
  if (offer?.supplierId !== 'metro' || sellerPack.unit !== 'piece' || sellerPack.amount === null) {
    return { document, catalogue: packaging ?? content }
  }

  if (sellerPack.amount === 1) {
    // METRO's packaging counts sale units. A container's capacity is not its stock unit.
    if (isMetroCountedContainer(offer)) {
      return metroContainerPacks(line, offer)
    }
    return { document, catalogue: content ?? packaging }
  }

  const contentSize = purchasePackSize(content)
  if (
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
  return { document, catalogue: packaging }
}
