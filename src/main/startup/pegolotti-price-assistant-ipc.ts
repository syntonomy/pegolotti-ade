import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { ipcMain } from 'electron'
import { z } from 'zod'
import type { PegolottiChatDraft } from '../../shared/pegolotti-chat-draft'
import { pegolottiDocumentPriceFocusSchema } from '../../shared/pegolotti-document-price-proof'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import {
  pegolottiDocumentPriceVariationDraft,
  pegolottiPriceVariationDraft,
  pegolottiTimelinePriceVariationDraft
} from '../bots/pegolotti-price-variation'
import { preparePriceWatchAssistant } from './pegolotti-assistant-provisioning'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { requirePegolottiMainWindow as assertMainWindow } from './pegolotti-main-window'

const variationRequest = z.union([
  pegolottiDocumentPriceFocusSchema,
  z.object({
    source: z.literal('portal').optional(),
    profileId: z.string().min(1).max(128),
    supplierId: pegolottiLiveSupplierIdSchema,
    reference: z.string().min(1).max(120),
    observedAt: z.iso.datetime({ offset: true }),
    revision: z.int().nonnegative().optional()
  })
])

export function registerPegolottiPriceAssistantIpc(): void {
  ipcMain.handle('pegolotti:prepareVariationAssistant', async (event, input: unknown) => {
    assertMainWindow(event)
    const args = variationRequest.safeParse(input)
    if (!args.success) {
      throw new Error('Le prix sélectionné n’est plus disponible. Revenez au suivi des prix.')
    }
    const { profileId, supplierId } = args.data
    const service = getPegolottiServiceForProfile(profileId)
    const supplierName = service.supplierName(supplierId)
    const evidence = args.data
    const timeline =
      'documentId' in evidence
        ? await service.prices.timelineMovement(evidence)
        : evidence.revision === undefined
          ? null
          : await service.prices.timelineMovement({
              supplierId,
              source: 'portal',
              reference: evidence.reference,
              revision: evidence.revision
            })
    let draft: PegolottiChatDraft | null
    if (timeline) {
      draft = pegolottiTimelinePriceVariationDraft(timeline, supplierName)
    } else if ('documentId' in args.data) {
      const price = await service.prices.documentMovement(args.data)
      draft = price ? pegolottiDocumentPriceVariationDraft(price, supplierName) : null
    } else {
      draft = pegolottiPriceVariationDraft(
        await service.priceHistory(supplierId, args.data.reference),
        args.data.observedAt,
        supplierName,
        args.data.revision
      )
    }
    if (!draft) {
      throw new Error(
        'Deux relevés fournisseur comparables sont nécessaires pour expliquer cette variation.'
      )
    }
    const assistant = await preparePriceWatchAssistant(profileId)
    if (
      assistant.paused ||
      assistant.agent !== 'codex' ||
      !isPegolottiAssistantPermissionMode(assistant.permissionMode)
    ) {
      throw new Error('L’Agent Veille est en pause ou sa configuration Codex a changé.')
    }
    getPegolottiServiceForProfile(profileId)
    return { bot: assistant, draft }
  })
}
