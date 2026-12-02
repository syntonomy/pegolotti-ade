import type {
  PegolottiCatalogueProduct,
  PegolottiSupplierStockEvidence
} from '../../shared/pegolotti-catalogue'

type Availability = NonNullable<PegolottiCatalogueProduct['availability']>

export function readReportedStockQuantity(value: unknown): number | null {
  const quantity =
    typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value.trim()) : value
  return typeof quantity === 'number' && Number.isSafeInteger(quantity) ? quantity : null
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

export function resolveSupplierStockEvidence(
  evidence: PegolottiSupplierStockEvidence | undefined,
  availability: Availability,
  stockPacks: number | null
): { availability: Availability; stockPacks: number | null } {
  const quantity = evidence?.reportedQuantity
  const withoutStock = quantity != null && quantity <= 0
  const orderAllowed = evidence?.orderAllowed
  const backordersAllowed = evidence?.outOfStockOrderAllowed
  if (withoutStock && orderAllowed === true && backordersAllowed === true) {
    return { availability: 'unknown', stockPacks: null }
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
