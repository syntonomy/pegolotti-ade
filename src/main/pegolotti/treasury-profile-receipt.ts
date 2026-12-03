import type { PegolottiBasketReceiptTarget } from '../../shared/pegolotti-basket-receipt'
import type { PegolottiTreasuryProjectionView } from '../../shared/pegolotti-treasury-projection'
import { pegolottiBasketCalculation } from './basket-calculation'
import type { PegolottiService } from './index'
import {
  readPegolottiTreasuryReceiptProjection,
  type TreasuryReceiptAuthority
} from './treasury-receipt-projection'

export function readPegolottiTreasuryProfileReceipt(
  service: PegolottiService,
  target: PegolottiBasketReceiptTarget,
  authority: TreasuryReceiptAuthority
): Promise<PegolottiTreasuryProjectionView> {
  const calculation = pegolottiBasketCalculation(service)
  return readPegolottiTreasuryReceiptProjection(target, authority, {
    findReceipt: (receiptId) => service.basketDraft.receipts.find(receiptId),
    readDraftRevision: async () => (await calculation.readSavedDraft(authority)).revision,
    async readCommercialRevision() {
      const { readPegolottiProfileCommercialEvidence } =
        await import('./gpt-basket-profile-evidence')
      const commercial = await readPegolottiProfileCommercialEvidence(service)
      return commercial.revision
    }
  })
}
