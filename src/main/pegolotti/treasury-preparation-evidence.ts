import type { PegolottiCommercialModules } from '../../shared/pegolotti-commercial-modules'
import { pegolottiBasketCalculation } from './basket-calculation'
import type { PegolottiService } from './index'

export async function readTreasuryPreparationEvidence(
  service: PegolottiService,
  profileId: string,
  assertActive: () => void
): Promise<PegolottiCommercialModules['treasuryPreparation']> {
  assertActive()
  const { basketDraft } = service
  const quote = (await basketDraft.carts.read())?.result
  if (quote?.treasuryProjection) {
    return {
      kind: 'saved-quote',
      asOf: quote.engine?.asOf ?? null,
      projection: quote.treasuryProjection
    }
  }
  const { revision } = await pegolottiBasketCalculation(service).readSavedDraft({
    isCurrent: () => {
      assertActive()
      return true
    }
  })
  const receiptId = await basketDraft.receipts.latestTreasuryReceiptId(revision)
  return receiptId ? { kind: 'receipt', target: { profileId, receiptId } } : undefined
}
