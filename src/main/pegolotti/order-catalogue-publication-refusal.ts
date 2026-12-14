import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { SupplierOrderCatalogueConclusionIssue } from './supplier-order-catalogue-case-result-contract'
import type {
  OrderCatalogueCandidateAvailability,
  OrderCatalogueAvailabilityProof
} from './supplier-order-catalogue-proposal-evidence'

export class OrderCatalogueProposalRefused extends Error {
  constructor(readonly refusal: OrderCatalogueProposalRefusal) {
    super('La proposition ne peut pas être publiée avec ces références.')
    this.name = 'OrderCatalogueProposalRefused'
  }
}

type ProposalOffer = Readonly<{ fournisseur: PegolottiLiveSupplierId; produit: string }>
type ProposalIssue =
  | {
      code: 'supplier-mismatch' | 'candidate-not-attested' | 'duplicate-candidate'
      productId: string
    }
  | {
      code: 'candidate-missing'
      productId: string
      proof: Extract<OrderCatalogueAvailabilityProof, { source: 'missing-catalogue-item' }>
    }
  | {
      code: 'candidate-unavailable'
      productId: string
      proof: OrderCatalogueAvailabilityProof & { availability: 'unavailable' }
    }

export type OrderCatalogueProposalRefusal = {
  kind: 'refused-before-publication'
  issues: readonly ProposalIssue[]
  next: 'choose-other-candidates-or-report-insufficient-evidence'
}

export type OrderCataloguePublicationRefusal =
  | OrderCatalogueProposalRefusal
  | {
      kind: 'refused-before-publication'
      stage: 'invalid-conclusion-arguments'
      issues?: readonly SupplierOrderCatalogueConclusionIssue[]
    }

export function validateOrderCatalogueProposalOffers(
  supplierId: PegolottiLiveSupplierId,
  candidates: readonly OrderCatalogueCandidateAvailability[],
  offers: readonly ProposalOffer[]
): OrderCatalogueProposalRefusal | null {
  const proofs = new Map(
    candidates.map(({ productId, availabilityProof }) => [productId, availabilityProof])
  )
  const selected = new Set<string>()
  const issues: ProposalIssue[] = []
  for (const { fournisseur, produit: productId } of offers) {
    if (fournisseur !== supplierId) {
      issues.push({ code: 'supplier-mismatch', productId })
      continue
    }
    if (selected.has(productId)) {
      issues.push({ code: 'duplicate-candidate', productId })
      continue
    }
    selected.add(productId)
    const proof = proofs.get(productId)
    if (!proof) {
      issues.push({ code: 'candidate-not-attested', productId })
    } else if (proof.source === 'missing-catalogue-item') {
      issues.push({ code: 'candidate-missing', productId, proof })
    } else if (proof.availability === 'unavailable') {
      issues.push({
        code: 'candidate-unavailable',
        productId,
        proof: { ...proof, availability: 'unavailable' }
      })
    }
  }
  return issues.length
    ? {
        kind: 'refused-before-publication',
        issues,
        next: 'choose-other-candidates-or-report-insufficient-evidence'
      }
    : null
}
