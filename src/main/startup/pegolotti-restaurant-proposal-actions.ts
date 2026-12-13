import { isOpenBotItemStatus } from '../../shared/bots/bot-items'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiStoreOfferInput,
  PegolottiStoreProposalDecision,
  PegolottiStoreProposalDecisions,
  PegolottiStoreProposalReview
} from '../../shared/pegolotti-restaurant-store'
import { completePegolottiProductProposals } from '../bots/pegolotti-product-proposal-completions'
import { pegolottiProductProposalUid } from '../bots/pegolotti-product-proposals'
import { rewriteLegacyPegolottiProductRequests } from '../bots/pegolotti-product-request-rewrite'
import type { PegolottiService } from '../pegolotti'
import { readProductReviewSupplierScope } from '../pegolotti/restaurant-product-review-supplier-scope'
import { catalogueStorePackQuantity } from '../pegolotti/restaurant-purchase-packaging'
import { mainProcessState as state } from './main-process-state'
import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import type { PegolottiArticleReviewTools } from '../bots/pegolotti-product-review-completion-tool'
import { publishPegolottiGeneralReviewProgress } from './pegolotti-product-review-activity'

async function verifiedProductProposal(
  service: PegolottiService,
  profileId: string,
  uid: string,
  owner?: string
) {
  const runtime = state.runtime
  const profile = state.activeOrcaProfile
  if (!runtime || profile?.profile.id !== profileId) {
    return null
  }
  const item = await runtime.botItems.store().get(uid)
  if (!item || state.runtime !== runtime || state.activeOrcaProfile !== profile) {
    return null
  }
  const review = await service.restaurantStore.productProposals.review(uid)
  if (
    !review ||
    (owner && item.ownerBotId !== owner) ||
    item.ownerBotId !== review.botId ||
    pegolottiProductProposalUid(review.botId, review.productId) !== uid
  ) {
    return null
  }
  return { review, canDecide: isOpenBotItemStatus(item.status) }
}

export async function readPegolottiProductProposal(
  service: PegolottiService,
  profileId: string,
  uid: string,
  owner?: string,
  canRead: (supplier: PegolottiLiveSupplierId) => boolean = () => true
): Promise<PegolottiStoreProposalReview | null> {
  const record = await verifiedProductProposal(service, profileId, uid, owner)
  if (!record) {
    return null
  }
  const { review, canDecide } = record
  const unit = (await service.restaurantStore.product(review.productId))?.product.unit
  return {
    profileId,
    uid,
    productId: review.canonicalProductId,
    revision: review.revision,
    canDecide,
    candidates: await Promise.all(
      review.candidates
        .filter(({ supplierId }) => canRead(supplierId))
        .map(async (candidate) => {
          const offer = await service.commerce.product(
            candidate.supplierId,
            candidate.supplierProductId
          )
          return {
            ...candidate,
            offer,
            quantityPerPack:
              offer && unit && !candidate.conversionReservation
                ? catalogueStorePackQuantity(offer, unit)
                : null
          }
        })
    )
  }
}

const stale = () => new Error('Cette proposition a changé. Ouvre-la de nouveau dans Mon magasin.')

export async function linkPegolottiStoreOffer(
  service: PegolottiService,
  offer: PegolottiStoreOfferInput,
  assertCurrent?: () => void,
  owner?: string
) {
  if (offer.proposal) {
    const { profileId, uid, revision } = offer.proposal
    const current = await verifiedProductProposal(service, profileId, uid, owner)
    const accepted = current?.review.candidates.some(
      (candidate) =>
        candidate.supplierId === offer.supplierId &&
        candidate.supplierProductId === offer.supplierProductId &&
        candidate.decision === 'accepted'
    )
    if (
      !current ||
      current.review.revision !== revision ||
      current.review.canonicalProductId !== offer.productId ||
      (!current.canDecide && !accepted)
    ) {
      throw stale()
    }
  }
  assertCurrent?.()
  const result = await service.restaurantStore.linkOffer(offer)
  resumePegolottiProductProposalCompletions(service, offer.productId)
  return result
}

export async function decidePegolottiProductProposal(
  service: PegolottiService,
  input: PegolottiStoreProposalDecision | PegolottiStoreProposalDecisions,
  assertCurrent?: () => void,
  owner?: string
) {
  const current = await verifiedProductProposal(service, input.profileId, input.uid, owner)
  if (!current?.canDecide || current.review.revision !== input.revision) {
    throw stale()
  }
  assertCurrent?.()
  await service.restaurantStore.productProposals.decide(input)
  resumePegolottiProductProposalCompletions(service, current.review.canonicalProductId)
  return current.review.canonicalProductId
}

export function pegolottiProductReviewForAgent({
  profileId,
  botId,
  getService,
  canRead
}: {
  profileId: string
  botId: string
  getService: () => PegolottiService
  canRead: (supplier: PegolottiLiveSupplierId) => boolean
}) {
  return {
    async pending(productId: string) {
      return (await getService().restaurantStore.productProposals.pendingForProducts([productId]))
        .filter((proposal) => proposal.botId === botId)
        .map(({ uid }) => uid)
    },
    async read(uid: string) {
      const service = getService()
      const review = await readPegolottiProductProposal(service, profileId, uid, botId, canRead)
      return getService() === service ? review : null
    },
    decide(input: Omit<PegolottiStoreProposalDecision, 'profileId'>, isCurrent: () => boolean) {
      const service = getService()
      return decidePegolottiProductProposal(
        service,
        { ...input, profileId },
        () => {
          if (!isCurrent() || getService() !== service || !canRead(input.supplierId)) {
            throw stale()
          }
        },
        botId
      )
    },
    link(offer: PegolottiStoreOfferInput, isCurrent: () => boolean) {
      const service = getService()
      return linkPegolottiStoreOffer(
        service,
        offer,
        () => {
          if (!isCurrent() || getService() !== service || !canRead(offer.supplierId)) {
            throw stale()
          }
        },
        botId
      )
    }
  }
}

export type PegolottiProductProposalActions = ReturnType<typeof pegolottiProductReviewForAgent>

export function pegolottiArticleReviewForAgent({
  profileId,
  botId,
  getService,
  canRead,
  assertCanConclude
}: {
  profileId: string
  botId: string
  getService: () => PegolottiService
  canRead: (supplier: PegolottiLiveSupplierId) => boolean
  assertCanConclude: () => void
}): PegolottiArticleReviewTools {
  const run = async <T>(
    operation: (
      service: PegolottiService,
      suppliers: PegolottiLiveSupplierId[],
      catalogueSuppliers: PegolottiLiveSupplierId[],
      assertCurrent: () => void
    ) => Promise<T>,
    conclude = false
  ): Promise<T> => {
    const service = getService()
    const { localSuppliers: suppliers, catalogueSuppliers } = await readProductReviewSupplierScope(
      service,
      canRead
    )
    const assertCurrent = () => {
      if (conclude) {
        assertCanConclude()
      }
      if (
        getService() !== service ||
        [...suppliers, ...catalogueSuppliers].some((id) => !canRead(id))
      ) {
        throw new Error('Le profil ou les droits de cet agent ont changé.')
      }
    }
    return withPegolottiDatabaseAuthority(assertCurrent, () =>
      operation(service, suppliers, catalogueSuppliers, assertCurrent)
    )
  }
  return {
    readArticle: (articleId, review) =>
      run((service, suppliers, catalogueSuppliers) =>
        service.restaurantStore.productReview.recordArticleRead(
          botId,
          suppliers,
          articleId,
          review,
          catalogueSuppliers
        )
      ),
    searchSupplier: (search) =>
      run((service, suppliers, catalogueSuppliers) =>
        service.restaurantStore.productReview.recordSupplierSearch(
          botId,
          suppliers,
          search,
          catalogueSuppliers
        )
      ),
    conclude: (conclusion) =>
      run(async (service, suppliers, catalogueSuppliers, assertCurrent) => {
        const review = service.restaurantStore.productReview
        const receipt = await review.completeArticle(
          botId,
          suppliers,
          conclusion,
          catalogueSuppliers
        )
        if (receipt.recorded) {
          try {
            assertCurrent()
            const progress = await review.progress(botId, suppliers, catalogueSuppliers)
            assertCurrent()
            if (progress?.revision === receipt.revision) {
              publishPegolottiGeneralReviewProgress(profileId, progress)
            }
          } catch {
            console.warn('[pegolotti] La progression sera publiée à la fin du tour.')
          }
        }
        return receipt
      }, true)
  }
}

export function resumePegolottiProductProposalCompletions(
  service: PegolottiService,
  productId?: string
): void {
  const runtime = state.runtime
  const profile = state.activeOrcaProfile
  if (!runtime || !profile) {
    return
  }
  const isCurrent = () => state.runtime === runtime && state.activeOrcaProfile === profile
  const inputs = {
    proposals: service.restaurantStore.productProposals,
    items: () => runtime.botItems.store(),
    isCurrent,
    changed: (botId: string) => {
      runtime.botItems.changed([botId])
      void runtime.botItems.sendOwedMail().catch(() => {})
    }
  }
  // At startup, requests still in the long format are rewritten before completion is checked.
  void (productId ? Promise.resolve(0) : rewriteLegacyPegolottiProductRequests(inputs))
    .catch(() => console.warn('[pegolotti] Les anciennes demandes seront réécrites plus tard.'))
    .then(() => completePegolottiProductProposals(inputs, productId))
    .catch(() => console.warn('[pegolotti] La synchronisation des propositions reste en attente.'))
}
