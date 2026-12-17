import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiBasketTreasuryProjection } from './pegolotti-treasury-projection'
import type { PegolottiBasketConditionProof } from './pegolotti-basket-conditions'
import type {
  PegolottiBasketReferenceSelection,
  PegolottiBasketRequiredReference
} from './pegolotti-basket-draft-edit'
import type { PegolottiDeclaredAnnualRebate } from './pegolotti-declared-commercial-conditions'

export type PegolottiBasketNeed = {
  productId: string
  quantity: number
  maximumQuantity: number
  acceptAlternatives?: boolean
  requiredReference?: PegolottiBasketRequiredReference
  packQuantity?: number
}

export type PegolottiBasketSupplierTerms = {
  supplierId: PegolottiLiveSupplierId
  minimumCents: number
  deliveryCents: number
  freeDeliveryFromCents: number | null
  immediateDiscounts: { fromCents: number; rateBps: number }[]
  deferredDiscountBps?: number
}

export type PegolottiBasketInput = {
  needs: PegolottiBasketNeed[]
  terms: PegolottiBasketSupplierTerms[]
}

export type PegolottiBasketDatedDeliveryPrice = { date: string; establishment: string }

export type PegolottiBasketAnnualRebate = Required<
  Omit<Extract<PegolottiDeclaredAnnualRebate, { status: 'declared' }>, 'status'>
> & { estimatedIncrementHtEur: number; includedInEconomic: boolean }

export type PegolottiBasketLine = {
  productId: string
  productName: string
  supplierId: PegolottiLiveSupplierId
  supplierProductId: string
  storeOfferLinkId?: string
  offerName: string
  supplierReference?: string
  packText?: string
  alternative?: true
  packs: number
  quantity: number
  unit: 'piece' | 'kg' | 'l'
  subtotalCents: number
  datedDeliveryPrice?: PegolottiBasketDatedDeliveryPrice
  currentPriceOnly?: true
  /** Priced from the same-day catalogue reading: recheck it in the supplier's cart. */
  priceToRecheck?: true
  /** Priced HT without a published VAT rate. */
  vatToConfirm?: true
  /** Priced at the catalogue's delivery or pickup price, as chosen by the owner. */
  priceFulfillment?: 'delivery' | 'pickup'
}

export type PegolottiBasketSupplierQuote = {
  supplierId: PegolottiLiveSupplierId
  supplierName?: string
  subtotalCents: number | null
  deliveryCents: number | null
  discountCents: number | null
  payableCents: number
  deferredCreditCents: number
  conditionProof?: PegolottiBasketConditionProof
  declaredConditions?: {
    annualRebate: 'none' | 'unknown' | 'declared'
    annualRebateDetails?: PegolottiBasketAnnualRebate
    revision: number
    updatedAt: string
    example: boolean
    /** Read by the connector on the portal, not confirmed by the owner. */
    observedOnPortal?: true
    summary?: string
  }
}

export type PegolottiBasketStockTarget =
  | { kind: 'zone'; zoneId: string; name: string }
  | {
      kind: 'package'
      supplierId: PegolottiLiveSupplierId
      supplierProductId: string
      zoneId?: string
      name: string
    }

export type PegolottiArchiveParity =
  | {
      status: 'unavailable'
      reason: 'no-witness' | 'source' | 'witness-format' | 'search-scope' | 'quote-proof'
    }
  | {
      status: 'match' | 'different' | 'search-incomplete'
      computedAt: string
      intentRevision: number
      searchComplete: boolean
      differences: ('selection' | 'allocation' | 'amounts' | 'conditions' | 'constraints')[]
    }

export type PegolottiBasketReferenceEvidence = {
  supplierId: PegolottiLiveSupplierId
  supplierName: string
  supplierProductId: string
  offerName: string
  reference: string | null
  defaultReference?: boolean
  usageComment?: string
  variant?: string
  reason?: string
  blocker?: string
  datedDeliveryPrice?: PegolottiBasketDatedDeliveryPrice
  quote?: {
    amountCents: number
    taxBasis: 'HT' | 'TTC'
    packQuantity: number
    unit: 'piece' | 'kg' | 'l'
  }
  selection?: Omit<PegolottiBasketReferenceSelection, 'profileId' | 'dispatchRevision'>
}

export type PegolottiBasketIssue = {
  kind:
    | 'product-missing'
    | 'reference'
    | 'offer'
    | 'availability'
    | 'fulfillment'
    | 'conditions'
    | 'constraints'
  message: string
  productId?: string
  productName?: string
  supplierId?: PegolottiLiveSupplierId
  supplierName?: string
  supplierProductId?: string
  offerName?: string
  cause?: PegolottiBasketReferenceBlocker
  /** What the catalogue states for a pack size the owner must confirm, so it is settled in place. */
  packaging?: { supplierText?: string; suggestedQuantity?: number }
  /** The connector could not read this fact from the supplier: the owner has nothing to settle. */
  connectorLimit?: true
}

/** Why a linked reference could not be priced today, so the owner gets the matching next step. */
export type PegolottiBasketReferenceBlocker =
  | 'no-reading'
  | 'reading-unreadable'
  | 'pack-unknown'
  | 'packaging-changed'
  | 'reference-missing'

export type PegolottiBasketEngine = {
  version: 'lab-v25'
  asOf: string
  searchComplete: boolean
  blockers: string[]
  issues?: PegolottiBasketIssue[]
  source?: 'archive' | 'current'
  archiveParity?: PegolottiArchiveParity
  conditionSuppliers?: { id: PegolottiLiveSupplierId; name: string }[]
  stockTargets?: PegolottiBasketStockTarget[]
  offerEvidence?: {
    productId: string
    productName: string
    references: PegolottiBasketReferenceEvidence[]
  }[]
  referenceScope?: {
    productId: string
    productName: string
    supplierName: string
    reference: PegolottiBasketRequiredReference
  }[]
}

export type PegolottiBasketResult =
  | {
      status: 'optimal' | 'best-found'
      lines: PegolottiBasketLine[]
      suppliers: PegolottiBasketSupplierQuote[]
      payableCents: number
      deferredCreditCents: number
      incrementalRebateCents?: number
      directCashTtcCents?: number | null
      economicCostHtCents?: number | null
      pricingBasis?: 'declared-current-purchase'
      stockUses?: {
        zone: string
        zoneId?: string
        quantity: number
        unit: 'm3' | 'pallet' | 'kg'
      }[]
      engine?: PegolottiBasketEngine
      cartPlanId?: string
      cartUnavailableSuppliers?: PegolottiLiveSupplierId[]
      /** Suppliers whose cart is the portal's order draft, submitted separately by the owner. */
      directOrderSuppliers?: PegolottiLiveSupplierId[]
      treasuryProjection?: PegolottiBasketTreasuryProjection
    }
  | {
      status: 'infeasible' | 'incomplete' | 'search-limited'
      productIds: string[]
      engine?: PegolottiBasketEngine
      reasons?: string[]
      treasuryProjection?: PegolottiBasketTreasuryProjection
    }
