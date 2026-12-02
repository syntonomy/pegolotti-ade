import type {
  PegolottiPriceSeriesQuery,
  PegolottiTimelinePriceMovement
} from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { metroPriceObservations } from './metro-price-observations'
import {
  packIdentity,
  purchasePackSize,
  restaurantPurchasePacks
} from './restaurant-purchase-packaging'
import { foldCatalogueText } from './supplier-catalogue'
import type { DocumentPriceIdentity } from './supplier-document-prices'

type Point = Omit<
  PegolottiTimelinePriceMovement,
  'previousAmountCents' | 'previousAmountMicros' | 'previousObservedAt'
>

export type PortalPoint = Point & {
  anchor: Extract<PegolottiPriceSeriesQuery, { source: 'portal' }>
}
type PortalIndex = Map<string, PortalPoint[]>

export function indexPortalPoints(
  points: readonly PortalPoint[],
  field: 'reference' | 'sourceUrl'
): PortalIndex {
  const index: PortalIndex = new Map()
  for (const point of points) {
    const identifier = point[field]
    if (!identifier) {
      continue
    }
    const key = JSON.stringify([point.supplierId, identifier])
    const matches = index.get(key) ?? []
    matches.push(point)
    index.set(key, matches)
  }
  return index
}

export function portalKey(point: PortalPoint): string {
  return JSON.stringify([
    'portal',
    point.supplierId,
    point.reference,
    point.unit,
    point.taxBasis,
    point.variant,
    point.packaging
  ])
}

function unitIdentity(value: string | null | undefined): string | undefined {
  if (!value) {
    return undefined
  }
  return foldCatalogueText(value)
    .trim()
    .replace(/\(s\)$/i, '')
    .replace(/s$/i, '')
}

export function cataloguePortalKey(
  evidence: DocumentPriceIdentity,
  product: PegolottiCatalogueProduct,
  byReference: PortalIndex,
  byUrl: PortalIndex
): string | undefined {
  const { sample, line } = evidence
  if (!sample.taxBasis || product.taxBasis !== sample.taxBasis) {
    return undefined
  }
  const packs = restaurantPurchasePacks(line, product)
  if (!packs.document || packIdentity(packs.document) !== packIdentity(packs.catalogue)) {
    return undefined
  }
  const printedCount = Number(line.printedPackQuantity?.replace(',', '.'))
  const { pieces, unit, amount } = purchasePackSize(packs.document)
  if (printedCount > 1 && printedCount !== (unit === 'piece' ? amount : pieces)) {
    return undefined
  }
  const hall = product.attributes?.find(({ name }) => name === 'Halle METRO')?.value
  const reference =
    product.supplierId === 'metro'
      ? hall &&
        metroPriceObservations([{ ...product, amountCents: 0, availability: 'unknown' }], hall)[0]
          ?.reference
      : product.reference
  const billingUnit = unitIdentity(line.billingUnit)
  const portalPoints = [
    ...(reference ? (byReference.get(JSON.stringify([sample.supplierId, reference])) ?? []) : []),
    ...(product.supplierId !== 'metro' && product.sourceUrl
      ? (byUrl.get(JSON.stringify([sample.supplierId, product.sourceUrl])) ?? [])
      : [])
  ]
  const keys = new Set(
    portalPoints
      .filter(
        (point) =>
          point.supplierId === sample.supplierId &&
          point.taxBasis === sample.taxBasis &&
          point.variant === (product.variant ?? null) &&
          point.packaging === (product.packaging ?? null) &&
          (billingUnit === undefined
            ? !/^(?:mg|g|kg|ml|cl|dl|l)$/.test(unitIdentity(point.unit) ?? '')
            : billingUnit === unitIdentity(point.unit) ||
              (point.unit === point.packaging && billingUnit === unitIdentity(product.unit))) &&
          (!point.sourceUrl || !product.sourceUrl || point.sourceUrl === product.sourceUrl)
      )
      .map(portalKey)
  )
  return keys.size === 1 ? keys.values().next().value : undefined
}
