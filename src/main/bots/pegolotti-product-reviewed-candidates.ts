import {
  PEGOLOTTI_STORE_RELATIONSHIP_LABELS,
  type PegolottiStoreProductDetails
} from '../../shared/pegolotti-restaurant-store'
import { catalogueStorePackQuantity } from '../pegolotti/restaurant-purchase-packaging'
import type { ReviewedStoreMatch } from '../pegolotti/restaurant-product-reviewed-matches'
import type {
  PegolottiProductProposal,
  ProductProposalContext
} from './pegolotti-product-proposals'

export async function reviewPegolottiProductCandidates(
  input: PegolottiProductProposal,
  details: PegolottiStoreProductDetails,
  { service, canRead }: ProductProposalContext
) {
  const reference =
    details.offers.find((link) => link.id === details.defaultOfferLinkId) ??
    details.offers.find((link) => link.kind === 'exact')
  const reviewedMatches: ReviewedStoreMatch[] = []
  const keys = new Set<string>()
  const directory = service.supplierDirectory?.()
  const candidates = await Promise.all(
    input.offres.map(
      async ({ fournisseur, produit, type, preuves, points_a_verifier, conversion_a_verifier }) => {
        const key = JSON.stringify([fournisseur, produit])
        const candidate = canRead(fournisseur)
          ? await service.commerce.product(fournisseur, produit)
          : null
        if (!candidate || keys.has(key) || candidate.availability === 'unavailable') {
          throw new Error('La référence ne peut pas être proposée.')
        }
        keys.add(key)
        const unit = details.product.unit
        const pack = catalogueStorePackQuantity(candidate, unit)
        reviewedMatches.push({
          offer: candidate,
          reference: reference?.offer ?? reference?.offerWhenLinked ?? null,
          relationship: type,
          unresolved: points_a_verifier,
          authorizedSuppliers: (
            directory?.map(({ id }) => id) ?? [
              fournisseur,
              ...(reference ? [reference.supplierId] : [])
            ]
          ).filter((id) => canRead(id))
        })
        const contents =
          pack === null
            ? 'Quantité par colis à vérifier'
            : `${pack.toLocaleString('fr-FR')} ${unit === 'piece' ? 'pièces' : unit} par colis`
        const supplierName = directory?.find(({ id }) => id === fournisseur)?.name ?? 'Fournisseur'
        const evidence = `${PEGOLOTTI_STORE_RELATIONSHIP_LABELS[type]} · ${supplierName} · ${candidate.name.slice(0, 200)}\nRéférence ${(candidate.reference ?? candidate.id).slice(0, 200)} · Format ${candidate.packaging?.slice(0, 200) ?? 'à vérifier'} · ${contents} · Relevé ${candidate.observedAt.slice(0, 40)}\nPreuves ${preuves}${points_a_verifier ? `\nÀ vérifier ${points_a_verifier}` : ''}${conversion_a_verifier ? `\nConversion à vérifier ${conversion_a_verifier}` : ''}`
        return { supplierId: fournisseur, supplierProductId: produit, kind: type, evidence }
      }
    )
  )
  return { candidates, reviewedMatches }
}
