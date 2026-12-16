import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiCatalogueProduct, PegolottiCatalogueRelation } from './pegolotti-catalogue'
import type {
  PegolottiStoreOfferComparison,
  PegolottiStoreOfferComparisonTarget
} from './pegolotti-store-offer-comparison'
import type {
  PegolottiPurchasePeriod,
  PegolottiPurchaseProductScope,
  PegolottiPurchaseStatistics
} from './pegolotti-purchase-statistics'

export const PEGOLOTTI_STORE_UNITS = ['piece', 'kg', 'l'] as const
export type PegolottiStoreUnit = (typeof PEGOLOTTI_STORE_UNITS)[number]
export const PEGOLOTTI_STORE_LINK_KINDS = ['exact', 'alternative'] as const
export type PegolottiStoreLinkKind = (typeof PEGOLOTTI_STORE_LINK_KINDS)[number]
export type PegolottiStoreOfferProvenance = 'manual' | 'purchase' | 'catalogue'
export const PEGOLOTTI_STORE_ALTERNATIVE_COMMENT_LIMIT = 500

export type PegolottiStoreProductInput = { name: string; unit: PegolottiStoreUnit }
export type PegolottiStoreProduct = PegolottiStoreProductInput & {
  id: string
  createdAt: string
  hasSupplierReference?: boolean
  /** The supplier reference the store shows for this article: its exact one first, as the catalogue has it now. */
  mainOffer?: PegolottiCatalogueProduct
  pendingSupplierProposalCount?: number
}

export type PegolottiStoreOfferInput = {
  productId: string
  supplierId: PegolottiLiveSupplierId
  supplierProductId: string
  kind: PegolottiStoreLinkKind
  relationship?: PegolottiStoreProposalKind
  quantityPerPack: number | null
  usageComment?: string
  expectedPackQuantity?: number
  proposal?: PegolottiStoreProposalScope
}

export type PegolottiStoreOfferLink = Omit<
  PegolottiStoreOfferInput,
  'productId' | 'proposal' | 'expectedPackQuantity'
> & {
  id: string
  linkedAt: string
  endedAt: string | null
  provenance: PegolottiStoreOfferProvenance
  packagingChanged: boolean
  relationshipToDefault?: PegolottiStoreProposalKind
  offer: PegolottiCatalogueProduct | null
  offerWhenLinked: PegolottiCatalogueProduct
}

export function storeOfferProvenance(value: unknown): PegolottiStoreOfferProvenance {
  return value === 'purchase' || value === 'catalogue' ? value : 'manual'
}

const storeProductMergeOrigins = [
  'review',
  'consolidation',
  'purchase-alias',
  'purchase-identity',
  'commercial-identity'
] as const

export type PegolottiStoreProductMergeOrigin = (typeof storeProductMergeOrigins)[number]

export function storeProductMergeOrigin(value: unknown): PegolottiStoreProductMergeOrigin {
  return storeProductMergeOrigins.find((origin) => origin === value) ?? 'review'
}

export type PegolottiStoreProductMerge = {
  id: string
  sourceId: string
  sourceName: string
  mergedAt: string
  origin: PegolottiStoreProductMergeOrigin
  reason: string | null
}

/** The owner's standing answer on acceptable replacements, so the agent stops asking per article. */
export type PegolottiStoreReplacementRules = {
  brand: 'same-brand' | 'any-brand'
  size: 'same-size' | 'close-size'
  updatedAt: string
}

/** Mon magasin search scope the owner can change. */
export type PegolottiStoreSearchSettings = {
  archivedCatalogues: boolean
}

/** An article merged before merges were journaled: shown for the owner to check, never changed. */
export type PegolottiStoreLegacyMerge = {
  sourceId: string
  sourceName: string
  keeperId: string
  keeperName: string
}

export type PegolottiStoreProductDetails = {
  product: PegolottiStoreProduct
  defaultOfferLinkId?: string
  offers: PegolottiStoreOfferLink[]
  history: PegolottiStoreOfferLink[]
  purchasedFrom?: PegolottiLiveSupplierId[]
  candidates?: PegolottiStoreComparisonCandidate[]
  proposalUids?: string[]
}

export type PegolottiStoreComparisonCandidate = {
  offer: PegolottiCatalogueProduct
  reason: PegolottiCatalogueRelation['reason'] | 'similar-name'
  relationship?: PegolottiStoreProposalKind
  quantityPerPack?: number | null
}

export const PEGOLOTTI_PROPOSAL_KINDS = [
  'identique',
  'autre_conditionnement',
  'alternative'
] as const
export type PegolottiStoreProposalKind = (typeof PEGOLOTTI_PROPOSAL_KINDS)[number]

export const PEGOLOTTI_STORE_RELATIONSHIP_LABELS: Readonly<
  Record<PegolottiStoreProposalKind, string>
> = {
  identique: 'Produit identique',
  autre_conditionnement: 'Autre conditionnement',
  alternative: 'Alternative'
}

export function storeRelationshipLinkKind(
  relationship: PegolottiStoreProposalKind
): PegolottiStoreLinkKind {
  return relationship === 'alternative' ? 'alternative' : 'exact'
}

export function storeLinkRelationship({
  kind,
  relationship
}: Pick<PegolottiStoreOfferInput, 'kind' | 'relationship'>): PegolottiStoreProposalKind {
  return relationship ?? (kind === 'alternative' ? 'alternative' : 'identique')
}
export type PegolottiStoreProposalScope = { profileId: string; uid: string; revision: number }

export type PegolottiStoreProposalCandidate = {
  supplierId: PegolottiLiveSupplierId
  supplierProductId: string
  kind: PegolottiStoreProposalKind
  confirmedRelationship?: PegolottiStoreProposalKind
  quantityPerPack?: number | null
  evidence: string
  conversionReservation?: string
  decision: 'pending' | 'accepted' | 'withdrawn' | 'rejected' | 'deferred'
  offer: PegolottiCatalogueProduct | null
}

export type PegolottiStoreProposalReview = PegolottiStoreProposalScope & {
  productId: string
  canDecide: boolean
  candidates: PegolottiStoreProposalCandidate[]
}

export type PegolottiStoreProposalDecision = PegolottiStoreProposalScope &
  Pick<PegolottiStoreProposalCandidate, 'supplierId' | 'supplierProductId'> & {
    decision: 'rejected' | 'deferred'
  }

/** One decision for several entries, recorded together before the proposal can complete. */
export type PegolottiStoreProposalDecisions = PegolottiStoreProposalScope &
  Pick<PegolottiStoreProposalDecision, 'decision'> & {
    candidates: Pick<PegolottiStoreProposalCandidate, 'supplierId' | 'supplierProductId'>[]
  }

export type PegolottiRestaurantStoreApi = {
  purchaseStatistics(
    period: PegolottiPurchasePeriod,
    scope: PegolottiPurchaseProductScope
  ): Promise<Pick<PegolottiPurchaseStatistics, 'products'>>
  listProducts(query?: string): Promise<PegolottiStoreProduct[]>
  product(productId: string): Promise<PegolottiStoreProductDetails | null>
  compareOffers?(
    target: PegolottiStoreOfferComparisonTarget
  ): Promise<PegolottiStoreOfferComparison>
  createProduct(input: PegolottiStoreProductInput): Promise<PegolottiStoreProduct>
  renameProduct(productId: string, name: string): Promise<PegolottiStoreProduct>
  linkOffer(input: PegolottiStoreOfferInput): Promise<PegolottiStoreProductDetails>
  setDefaultOffer(productId: string, linkId: string): Promise<PegolottiStoreProductDetails>
  setAlternativeComment(
    productId: string,
    linkId: string,
    usageComment: string
  ): Promise<PegolottiStoreProductDetails>
  withdrawLink(productId: string, linkId: string): Promise<PegolottiStoreProductDetails>
  replacementRules?(): Promise<PegolottiStoreReplacementRules | null>
  setReplacementRules?(
    rules: Omit<PegolottiStoreReplacementRules, 'updatedAt'>
  ): Promise<PegolottiStoreReplacementRules>
  searchSettings?(): Promise<PegolottiStoreSearchSettings>
  setSearchSettings?(settings: PegolottiStoreSearchSettings): Promise<PegolottiStoreSearchSettings>
  legacyMerges?(): Promise<PegolottiStoreLegacyMerge[]>
  keepLegacyMerge?(sourceId: string): Promise<PegolottiStoreLegacyMerge[]>
  productMerges?(productId: string): Promise<PegolottiStoreProductMerge[]>
  separateMerge?(productId: string, mergeId: string): Promise<PegolottiStoreProductDetails>
  proposalReview?(profileId: string, uid: string): Promise<PegolottiStoreProposalReview | null>
  decideProposal?(
    input: PegolottiStoreProposalDecision | PegolottiStoreProposalDecisions
  ): Promise<void>
}
