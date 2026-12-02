import type { PegolottiCommercialModules } from '../../shared/pegolotti-commercial-modules'
import { pegolottiBasketCalculation } from './basket-calculation'
import type { PegolottiService } from './index'

export function readTreasuryPreparationEvidence(
  service: PegolottiService,
  profileId: string,
  assertActive: () => void
): PegolottiCommercialModules['treasuryPreparation'] {
  assertActive()
  const { basketDraft } = service
  const quote = basketDraft.carts.read()?.result
  if (quote?.treasuryProjection) {
    return {
      kind: 'saved-quote',
      asOf: quote.engine?.asOf ?? null,
      projection: quote.treasuryProjection
    }
  }
  const { revision } = pegolottiBasketCalculation(service).readSavedDraft({
    isCurrent: () => {
      assertActive()
      return true
    }
  })
  const receiptId = basketDraft.receipts.latestTreasuryReceiptId(revision)
  return receiptId ? { kind: 'receipt', target: { profileId, receiptId } } : undefined
}
