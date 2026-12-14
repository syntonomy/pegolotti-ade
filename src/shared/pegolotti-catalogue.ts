import type { PegolottiLiveSupplierId, PegolottiPriceFocus } from './pegolotti'
import type { PegolottiLog } from './pegolotti-logs'
import type { PegolottiProductMeasurement } from './pegolotti-product-measurements'
import type { PegolottiSupplierOrderCondition } from './pegolotti-supplier-order-conditions'
import type { PegolottiCataloguePrice } from './pegolotti-catalogue-prices'
import type { PegolottiCatalogueQualityIssue } from './pegolotti-catalogue-quality'

export type PegolottiPromotionEvidence =
  | { kind: 'struck-price' | 'delivery-discount'; previousAmountCents: number }
  | { kind: 'variant-flag' }
  | { kind: 'store-promotion'; label: string }
  | { kind: 'supplier-listing'; label: string }

export type PegolottiPromotionCoverage = 'listed' | 'partial' | 'unknown' | 'unavailable'

export type PegolottiPromotionDailyCheck = {
  runId?: string
  status: 'done' | 'failed' | 'needs_login'
  checkedAt: string
  lastSuccessAt: string | null
  coverage: 'listed' | 'partial' | null
  count: number | null
}

export type PegolottiPromotionRunReceipt = PegolottiPromotionDailyCheck & {
  supplierId: PegolottiLiveSupplierId
  runId: string
  provenance: 'recorded' | 'legacy'
  store: string | null
  failure: Pick<PegolottiLog, 'code' | 'httpStatus' | 'retryAt'> | null
}

export type PegolottiPromotionPeriod = {
  firstSeenAt: string
  lastSeenAt: string
  endedAt: string | null
  store?: string
  source?: 'invoice'
  amountMicros?: number
  taxBasis?: 'HT' | 'TTC'
}

export type PegolottiCataloguePriceLink = {
  source: 'portal' | 'order' | 'invoice'
  observedAt: string
  focus: PegolottiPriceFocus
}

export type PegolottiCatalogueProductScope = {
  profileId: string
  supplierId: PegolottiLiveSupplierId
  productId: string
}

export type PegolottiSupplierStockEvidence = {
  reportedQuantity: number | null
  orderAllowed: boolean | null
  outOfStockOrderAllowed: boolean | null
}

export const PEGOLOTTI_CATALOGUE_STALE_AFTER_MS = 48 * 60 * 60_000

export function isPegolottiCatalogueStale(observedAt: string | null | undefined, now: number) {
  const at = Date.parse(observedAt ?? '')
  return Number.isFinite(at) && now - at > PEGOLOTTI_CATALOGUE_STALE_AFTER_MS
}

// Portals publish huge placeholders for unlimited stock and negative counts for oversold items.
export const PEGOLOTTI_MAX_PUBLISHED_STOCK_QUANTITY = 100_000

/** A stock seeded at a round sentinel (50 000, 100 000) and decremented by sales, not a count. */
export function isPegolottiPlaceholderStockQuantity(quantity: number): boolean {
  return (
    quantity > PEGOLOTTI_MAX_PUBLISHED_STOCK_QUANTITY ||
    [50_000, 100_000].some((sentinel) => quantity <= sentinel && quantity >= sentinel * 0.8)
  )
}

export function pegolottiPublishedStockQuantity(
  quantity: number | null | undefined
): number | null {
  return typeof quantity === 'number' &&
    Number.isSafeInteger(quantity) &&
    !isPegolottiPlaceholderStockQuantity(quantity)
    ? Math.max(0, quantity)
    : null
}

export type PegolottiStockObservation = Omit<PegolottiSupplierStockEvidence, 'reportedQuantity'> & {
  reportedQuantity: number
  observedAt: string
  lastSeenAt: string
}

export type PegolottiCatalogueIdentityEvidence = {
  tradeItemGtin?: string
  containedUnitGtin?: string
  containedUnits?: number
  supplierVariantId?: string
  supplierVariantQuantity?: number
}

export type PegolottiCatalogueProduct = {
  supplierId: PegolottiLiveSupplierId
  id: string
  name: string
  observedAt: string
  reference?: string | null
  description?: string | null
  sourceUrl?: string | null
  imageUrl?: string | null
  brand?: string | null
  category?: string | null
  packaging?: string | null
  format?: string | null
  unit?: string | null
  variant?: string | null
  variantGroupId?: string | null
  amountCents?: number | null
  taxBasis?: 'HT' | 'TTC' | null
  vatRate?: number | null
  priceBasis?: PegolottiCataloguePrice['priceBasis']
  fulfillment?: PegolottiCataloguePrice['fulfillment'] | null
  prices?: PegolottiCataloguePrice[]
  promotion?: 'active' | 'inactive' | null
  promotionEvidence?: PegolottiPromotionEvidence
  promotionPeriods?: PegolottiPromotionPeriod[]
  availability?: 'available' | 'unavailable' | 'unknown'
  stockEvidence?: PegolottiSupplierStockEvidence
  minQuantity?: number | null
  quantityStep?: number | null
  /** Rules read in the supplier cart, kept until a catalogue reading of the same rule replaces them. */
  cartQuantityRules?: { minQuantity?: number; quantityStep?: number }
  attributes?: { name: string; value: string }[]
  measurements?: PegolottiProductMeasurement[]
  identity?: PegolottiCatalogueIdentityEvidence
  qualityIssues?: PegolottiCatalogueQualityIssue[]
}

export type PegolottiCatalogueRelation = {
  offer: PegolottiCatalogueProduct
  reason: 'same-gtin' | 'same-consumer-unit' | 'same-supplier-variant'
  relationship: 'identique' | 'autre_conditionnement'
}

export type PegolottiCataloguePartialReason =
  | 'unrecognized-format'
  | 'variants'
  | 'portal-limit'
  | 'missing-details'
  | 'removed-products'
  | 'unknown'

export type PegolottiCatalogueFailureReason =
  | 'rate-limited'
  | 'temporary-unavailable'
  | 'login-required'
  | 'portal-access-denied'
  | 'portal-context-missing'
  | 'incompatible-response'
  | 'pagination-inconsistent'
  | 'operation-failed'
  // Cut short by quitting or pausing the app, never by the owner or a source change: resumed at start.
  | 'interrupted'

export type PegolottiCatalogueState = {
  supplierId: PegolottiLiveSupplierId
  status: 'idle' | 'running' | 'paused' | 'complete' | 'partial' | 'failed'
  runId?: string
  partialReason?: PegolottiCataloguePartialReason
  failureReason?: PegolottiCatalogueFailureReason
  retryAt?: string
  count: number
  batches: number
  inspectedCount: number
  expectedCount: number | null
  progressUnit?: 'variants' | 'products'
  importedCount?: number
  /** Distinct product categories this reading covered, rather than the portal route it started from. */
  categoryCount?: number
  missingCount?: number
  error: string | null
  updatedAt: string | null
  importAvailable: boolean
  cartAvailable: boolean
  canChangeVariant: boolean
  liveOfferAvailable?: true
  promotionCoverage?: PegolottiPromotionCoverage
  promotionCheck?: PegolottiPromotionDailyCheck | null
  qualityWarningCount?: number
}

export type PegolottiCataloguePage = {
  state: PegolottiCatalogueState
  products: PegolottiCatalogueProduct[]
  total: number
  facets?: { categories: string[]; brands: string[] }
}

export type PegolottiCatalogueFilters = {
  category?: string
  brand?: string
  availability?: NonNullable<PegolottiCatalogueProduct['availability']>
  promotionOnly?: boolean
  promotionHistory?: boolean
  qualityIssuesOnly?: boolean
  sort?: 'name' | 'recent' | 'price-asc' | 'price-desc'
}

export type PegolottiCatalogueQuery = {
  query: string
  offset: number
  limit: number
  productId?: string
  filters?: PegolottiCatalogueFilters
}

export type PegolottiCartChange =
  | { kind: 'add'; productId: string; quantity: number }
  | { kind: 'remove'; lineId: string }
  | { kind: 'set-quantity'; lineId: string; quantity: number }
  | { kind: 'set-variant'; lineId: string; productId: string }

export type PegolottiCatalogueCartQuantity = {
  quantity: number
  scopeFingerprint?: string
} & ({ productId: string; lineId?: never } | { lineId: string; productId?: never })

export type PegolottiPreparedCartChange = {
  intentId: string
  label: string
}

export type PegolottiSupplierCartProof = {
  scopeFingerprint: string | null
  contentFingerprint: string
}

export type PegolottiSupplierOrderPortalInput = {
  profileId: string
  supplierId: PegolottiLiveSupplierId
}

export type PegolottiSupplierOrderPortalResult = { status: 'opened' | 'session-required' }

export type PegolottiSupplierCheckoutInput = PegolottiSupplierOrderPortalInput & {
  proof: PegolottiSupplierCartProof
}

export type PegolottiSupplierCheckoutResult = 'checkout' | 'cart'

export type PegolottiSupplierCart = {
  supplierId: PegolottiLiveSupplierId
  lines: {
    id: string
    productId: string
    name: string
    quantity: number
    amountCents?: number | null
    category?: string | null
    variant?: string | null
    variantKey?: string | null
    packaging?: string | null
    format?: string | null
    unit?: string | null
    minQuantity?: number | null
    quantityStep?: number | null
  }[]
  totalCents?: number | null
  totalTaxBasis?: 'HT' | 'TTC' | null
  fulfillment?: 'delivery' | 'pickup' | null
  proof?: PegolottiSupplierCartProof
  checkout?: boolean
  orderConditions?: PegolottiSupplierOrderCondition[]
}
