import {
  PEGOLOTTI_MAX_PUBLISHED_STOCK_QUANTITY,
  isPegolottiPlaceholderStockQuantity,
  type PegolottiCatalogueProduct,
  type PegolottiSupplierStockEvidence
} from '../../shared/pegolotti-catalogue'

type Availability = NonNullable<PegolottiCatalogueProduct['availability']>

export function readReportedStockQuantity(value: unknown): number | null {
  const quantity =
    typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value.trim()) : value
  return typeof quantity === 'number' &&
    Number.isSafeInteger(quantity) &&
    quantity <= PEGOLOTTI_MAX_PUBLISHED_STOCK_QUANTITY
    ? quantity
    : null
}

export function readSupplierStockFlag(value: unknown): boolean | null {
  const flag = typeof value === 'string' ? value.trim().toLowerCase() : value
  if (flag === true || flag === 1 || flag === '1' || flag === 'true') {
    return true
  }
  if (flag === false || flag === 0 || flag === '0' || flag === 'false') {
    return false
  }
  return null
}

// A listing without its own availability is orderable when the portal allows ordering a stocked item.
export function listedSupplierAvailability({
  availability,
  stockEvidence
}: Pick<PegolottiCatalogueProduct, 'availability' | 'stockEvidence'>): Availability {
  return (
    availability ??
    (stockEvidence?.orderAllowed === true && (stockEvidence.reportedQuantity ?? 0) > 0
      ? 'available'
      : 'unknown')
  )
}

export function resolveSupplierStockEvidence(
  evidence: PegolottiSupplierStockEvidence | undefined,
  availability: Availability,
  stockPacks: number | null
): { availability: Availability; stockPacks: number | null } {
  const quantity = evidence?.reportedQuantity
  const withoutStock = quantity != null && quantity <= 0
  const orderAllowed = evidence?.orderAllowed
  const backordersAllowed = evidence?.outOfStockOrderAllowed
  // A portal that takes orders without stock sells the listing; its cart settles the delivery.
  if (withoutStock && orderAllowed === true && backordersAllowed === true) {
    return { availability: 'available', stockPacks: PEGOLOTTI_MAX_PUBLISHED_STOCK_QUANTITY }
  }
  if (orderAllowed === false || (withoutStock && backordersAllowed === false)) {
    return { availability: 'unavailable', stockPacks: 0 }
  }
  if (availability === 'unavailable') {
    return { availability, stockPacks: 0 }
  }
  if (withoutStock) {
    return { availability: 'unknown', stockPacks: null }
  }
  return { availability, stockPacks }
}

/** Keeps a listing's availability but stores a placeholder stock count as unknown. */
export function withoutPlaceholderStock<T extends Pick<PegolottiCatalogueProduct, 'stockEvidence'>>(
  product: T
): T {
  const evidence = product.stockEvidence
  return evidence?.reportedQuantity != null &&
    isPegolottiPlaceholderStockQuantity(evidence.reportedQuantity)
    ? { ...product, stockEvidence: { ...evidence, reportedQuantity: null } }
    : product
}
