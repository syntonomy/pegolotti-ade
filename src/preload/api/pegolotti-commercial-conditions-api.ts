import type { Bot } from '../../shared/bot-types'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiChatDraft } from '../../shared/pegolotti-chat-draft'
import type {
  PegolottiCommercialContractImportResult,
  PegolottiDeclaredCommercialConditions
} from '../../shared/pegolotti-declared-commercial-conditions'

type SupplierScope = { profileId: string; supplierId: PegolottiLiveSupplierId }
type DeclaredRevision = SupplierScope & { revision: number }

export type PegolottiCommercialConditionsApi = {
  readDeclaredCommercialConditions(
    input: SupplierScope
  ): Promise<PegolottiDeclaredCommercialConditions>
  saveDeclaredCommercialConditions(
    input: SupplierScope & { text: string; expectedRevision: number; retainContract?: boolean }
  ): Promise<PegolottiDeclaredCommercialConditions>
  importDeclaredCommercialContract?(
    input: SupplierScope & { expectedRevision: number }
  ): Promise<PegolottiCommercialContractImportResult>
  loadDeclaredCommercialConditionsExample(
    input: SupplierScope & { expectedRevision: number }
  ): Promise<PegolottiDeclaredCommercialConditions>
  confirmDeclaredCommercialConditions(
    input: DeclaredRevision & {
      proposalId: string
      effectiveFrom?: string
      replacesVersionId?: string
    }
  ): Promise<PegolottiDeclaredCommercialConditions>
  prepareCommercialConditionsAssistant(
    input: DeclaredRevision & { amendment?: boolean }
  ): Promise<{ bot: Bot; draft: PegolottiChatDraft }>
}
