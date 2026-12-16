import type { Bot } from '../../shared/bot-types'
import type { PegolottiDocumentPriceFocus, PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiChatDraft,
  PegolottiChatDraftRegistration
} from '../../shared/pegolotti-chat-draft'

export type PegolottiAssistantApi = {
  registerChatDraft(input: PegolottiChatDraftRegistration): Promise<void>
  prepareMainAssistant(): Promise<Bot>
  prepareInvoicesAssistant(): Promise<Bot>
  prepareStocksAssistant(): Promise<Bot>
  prepareOrdersAssistant(): Promise<Bot>
  prepareSuppliersAssistant(): Promise<Bot>
  prepareProductsAssistant(): Promise<Bot>
  preparePurchasingAssistant(): Promise<Bot>
  preparePriceWatchAssistant(): Promise<Bot>
  prepareSupplierAgent(supplierId: PegolottiLiveSupplierId): Promise<Bot>
  syncSupplierAgents(): Promise<Bot[]>
  createAssistant(args: { name: string; instructions: string }): Promise<Bot>
  prepareVariationAssistant(
    args:
      | PegolottiDocumentPriceFocus
      | {
          profileId: string
          supplierId?: PegolottiLiveSupplierId
          reference: string
          observedAt: string
          revision?: number
        }
  ): Promise<{ bot: Bot; draft: PegolottiChatDraft }>
}
