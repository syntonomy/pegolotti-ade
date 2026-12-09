import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiCatalogueProduct } from './pegolotti-catalogue'
import type {
  PegolottiStoreLinkKind,
  PegolottiStoreProduct,
  PegolottiStoreProposalKind
} from './pegolotti-restaurant-store'
import type { PegolottiBasketReferenceSelection } from './pegolotti-basket-draft-edit'
import type { PegolottiProductMeasurement } from './pegolotti-product-measurements'

export type PegolottiStoreOfferComparisonTarget = {
  profileId: string
  productId: string
  reference?: { supplierId: PegolottiLiveSupplierId; supplierProductId: string }
}

export type PegolottiStoreOfferComparison = {
  product: PegolottiStoreProduct
  asOf: string
  rows: {
    id: string
    kind: PegolottiStoreLinkKind
    relationship?: PegolottiStoreProposalKind
    defaultReference?: boolean
    usageComment?: string
    supplierId: PegolottiLiveSupplierId
    supplierProductId: string
    reference: string | null
    name: string
    packaging: string | null
    format?: string | null
    measurements?: PegolottiProductMeasurement[]
    fulfillment?: PegolottiCatalogueProduct['fulfillment']
    priceBasis?: PegolottiCatalogueProduct['priceBasis']
    prices?: PegolottiCatalogueProduct['prices']
    observedAt: string
    availability: NonNullable<PegolottiCatalogueProduct['availability']>
    observedAmountCents: number | null
    taxBasis: NonNullable<PegolottiCatalogueProduct['taxBasis']> | null
    packQuantity: number | null
    unitPrice: number | null
    missing: string[]
    selection?: Omit<PegolottiBasketReferenceSelection, 'profileId'>
  }[]
}
