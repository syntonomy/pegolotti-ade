import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { translateMain } from '../i18n/main-i18n'
import { z } from 'zod'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import { PEGOLOTTI_DELEGATE_PURCHASING_TOOL } from '../../shared/pegolotti-supplier-chat'
import { runtimeBotChats } from '../bots/bot-chat-session'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import {
  pegolottiBasketCalculation,
  pegolottiBasketSuppliers
} from '../pegolotti/basket-calculation'
import { proposeBasketSupplierAccess } from '../pegolotti/basket-supplier-access-proposals'
import {
  delegatePegolottiPurchasingPreparation,
  PegolottiPurchasingDelegationError,
  requireAuthorizedPreparation,
  type PegolottiPurchasingDelegationScope
} from '../pegolotti/pegolotti-purchasing-delegation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { preparePurchasingAssistant } from './pegolotti-assistant-provisioning'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

const inputSchema = z.strictObject({})
const descriptor = {
  name: PEGOLOTTI_DELEGATE_PURCHASING_TOOL,
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.purchasing.tool.53f0cf8391',
      'Delegate calculation of the order preparation saved in My Store to the Purchasing Agent. If specialist permissions are missing, present the card that lets the restaurant owner grant them and resume calculation.'
    )
  },
  inputSchema: z.toJSONSchema(inputSchema)
}

function refused(text: string): { success: false; text: string } {
  return { success: false, text }
}

export function pegolottiCodexPurchasingTool(
  runtime: OrcaRuntimeService
): CodexStructuredDynamicToolResolver {
  return (origin) => {
    const scope = pegolottiPrincipalToolOrigin(runtime, origin)
    if (!scope) {
      return undefined
    }
    const { profileId, principal } = scope
    return {
      descriptor,
      async invoke(call) {
        if (!inputSchema.safeParse(call.arguments).success) {
          return refused('L’Agent Achats reprend la préparation enregistrée dans Mon magasin.')
        }
        const { caller, isCurrent, requestId } = scope.call(call)
        if (!isCurrent()) {
          return refused('Cette conversation a changé. Renvoie la demande depuis le profil actif.')
        }
        try {
          const admitted = await caller()
          if (!admitted) {
            return refused('La conversation source a changé. Relance cette demande.')
          }
          const assertAccess = await requirePegolottiCommercialAccess('preparation', profileId)
          const service = getPegolottiServiceForProfile(profileId)
          const calculation = pegolottiBasketCalculation(service)
          const authority = {
            isCurrent: () => {
              if (!isCurrent() || getPegolottiServiceForProfile(profileId) !== service) {
                return false
              }
              assertAccess()
              return true
            }
          }
          const { draft, revision: draftRevision } = await calculation.readSavedDraft(authority)
          if (!draft.needs.length) {
            return refused(
              'Ajoute les articles et quantités de cette préparation dans Mon magasin.'
            )
          }
          const specialist = await preparePurchasingAssistant(profileId)
          if (
            !specialist.paused &&
            specialist.agent === 'codex' &&
            isPegolottiAssistantPermissionMode(specialist.permissionMode)
          ) {
            const proposal = await proposeBasketSupplierAccess(
              service,
              { profileId, botId: specialist.id, revision: draftRevision },
              {
                ...authority,
                canReadSupplier: (id) => hasPegolottiSupplierReadAccess(specialist, id)
              }
            )
            if (proposal) {
              return { success: true, text: JSON.stringify(proposal) }
            }
          }
          const request = {
            caller: admitted,
            requestId,
            draftRevision,
            recipientBotId: specialist.id
          }
          const preparationRevision = service.storageRevision()
          const now = await calculation.readSavedDraft(authority)
          const preparation = {
            revision: now.revision,
            hasNeeds: now.draft.needs.length > 0,
            suppliers: await pegolottiBasketSuppliers(now.draft, service.restaurantStore)
          }
          const delegation: PegolottiPurchasingDelegationScope = {
            runtime,
            profileId,
            isCurrentProfile: authority.isCurrent,
            hasSupplier: (id) => service.liveSupplierIds().includes(id),
            readPreparation: () => {
              if (!authority.isCurrent() || service.storageRevision() !== preparationRevision) {
                throw new Error('La préparation a changé pendant sa lecture.')
              }
              return preparation
            }
          }
          requireAuthorizedPreparation(delegation, request)
          await runtimeBotChats(runtime).ensure(specialist.id)
          const receipt = await delegatePegolottiPurchasingPreparation(delegation, request)
          return {
            success: true,
            text: JSON.stringify({
              profileId,
              draftRevision,
              delegatorName: principal()?.name,
              recipientName: specialist.name,
              ...receipt
            })
          }
        } catch (error) {
          return refused(
            error instanceof PegolottiPurchasingDelegationError
              ? error.message
              : 'La délégation à l’Agent Achats est momentanément indisponible.'
          )
        }
      }
    }
  }
}
