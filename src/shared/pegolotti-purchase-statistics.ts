import type { PegolottiLiveSupplierId, PegolottiOrderLine } from './pegolotti'
import type {
  PegolottiStoreProduct,
  PegolottiStoreProposalKind
} from './pegolotti-restaurant-store'

export const PEGOLOTTI_PURCHASE_PERIODS = ['7', '30', '90', 'all'] as const
export type PegolottiPurchasePeriod = (typeof PEGOLOTTI_PURCHASE_PERIODS)[number]

export function isPegolottiPurchasePeriod(value: unknown): value is PegolottiPurchasePeriod {
  return PEGOLOTTI_PURCHASE_PERIODS.some((period) => period === value)
}

export type PegolottiPurchaseEvidence = {
  id: string
  orderId: string
  orderReference: string | null
  orderProvenance: 'portal' | 'reconstructed'
  supplierId: PegolottiLiveSupplierId
  labels: string[]
  date: string | null
  quantity: number | null
  amountHtCents: number | null
  lines?: PegolottiPurchaseEvidenceLine[]
}

export type PegolottiPurchaseProductScope = {
  profileId: string
  productId: string
  supplierId?: PegolottiLiveSupplierId
}

export type PegolottiPurchaseEvidenceLine = Pick<
  PegolottiOrderLine,
  'name' | 'reference' | 'billingUnit' | 'printedPackQuantity' | 'taxBasis' | 'promotion'
> & {
  supplierId: PegolottiLiveSupplierId
  source: 'order'
  documentId: string
  documentLabel: string
  documentDate: string | null
  lineNumber: number
  fingerprint?: string
  orderedQuantity: number | null
  storeQuantity: number | null
  unitPriceMicros: number | null
  amountHtCents: number | null
  originalLine?: Pick<
    PegolottiOrderLine,
    | 'name'
    | 'reference'
    | 'gtin'
    | 'quantity'
    | 'billingUnit'
    | 'printedPackQuantity'
    | 'unitPriceCents'
    | 'unitPriceDecimal'
    | 'totalCents'
    | 'taxBasis'
    | 'promotion'
  >
  referenceRelation?: 'default' | PegolottiStoreProposalKind
  defaultReference?: {
    supplierId: PegolottiLiveSupplierId
    reference?: string
    name: string
  }
}

export type PegolottiPurchaseStatistic = {
  product: PegolottiStoreProduct
  purchases: number
  quantity: number | null
  amountHtCents: number | null
  quantityUnknown: number
  amountHtUnknown: number
  evidence: PegolottiPurchaseEvidence[]
}

export type PegolottiPurchaseStatistics = {
  products: PegolottiPurchaseStatistic[]
  purchases: number
  purchasesWithoutLines: number
  matchedLines: number
  unmatchedLines: number
  undatedPurchases: number
  creditsExcluded: number
  mergedOrdersExcluded: number
  invoicesToReview: number
}

export type PegolottiPurchaseStatisticsApi = {
  purchaseStatistics(
    profileId: string,
    period: PegolottiPurchasePeriod,
    supplierId?: PegolottiLiveSupplierId
  ): Promise<PegolottiPurchaseStatistics>
}
