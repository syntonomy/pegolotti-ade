import type { PegolottiService } from '../pegolotti'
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
  const record = (error: string | null) =>
    service.restaurantStore.productReview.recordPublicationResult(
      botId,
      service.liveSupplierIds().filter((id) => canRead(id)),
      proposal.article,
      error
    )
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
