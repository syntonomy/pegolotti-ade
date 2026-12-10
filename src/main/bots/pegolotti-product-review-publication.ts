import type { PegolottiService } from '../pegolotti'
import { readProductReviewSupplierScope } from '../pegolotti/restaurant-product-review-supplier-scope'
import {
  savePegolottiProductProposal,
  type PegolottiProductProposal,
  type ProductProposalContext
} from './pegolotti-product-proposals'

export async function savePegolottiProductReview(
  context: ProductProposalContext & { service: PegolottiService },
  proposal: PegolottiProductProposal
) {
  const { service, botId, canRead } = context
  const record = async (error: string | null) => {
    const { localSuppliers, catalogueSuppliers } = await readProductReviewSupplierScope(
      service,
      canRead
    )
    await service.restaurantStore.productReview.recordPublicationResult(
      botId,
      localSuppliers,
      proposal.article,
      error,
      catalogueSuppliers
    )
  }
  let result: Awaited<ReturnType<typeof savePegolottiProductProposal>>
  try {
    result = await savePegolottiProductProposal(context, proposal)
  } catch (error) {
    await record(
      error instanceof Error ? error.message : 'La publication du rapprochement a échoué.'
    )
    throw error
  }
  await record(null)
  return result
}
