import { translateMain } from '../i18n/main-i18n'
import { z } from 'zod'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import { pegolottiOrderDocumentId } from '../../shared/pegolotti-order-chat'
import { PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL } from '../../shared/pegolotti-supplier-chat'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { runtimeBotChats } from '../bots/bot-chat-session'
import { consultSupplierOrders } from '../bots/pegolotti-supplier-readings'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { delegatePegolottiOrderReport } from '../pegolotti/pegolotti-order-delegation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { prepareOrdersAssistant } from './pegolotti-assistant-provisioning'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

const orderReportInput = z.strictObject({
  supplierId: pegolottiLiveSupplierIdSchema,
  orderId: pegolottiOrderDocumentId.optional()
})
const descriptor = {
  name: PEGOLOTTI_DELEGATE_ORDER_REPORT_TOOL,
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.orders.tool.5c6cebb727',
      "Delegate local tracking of a supplier's orders or reading an identified order to the Order Agent. Return the task and its assignment. The specialist sends the report afterwards."
    )
  },
  inputSchema: z.toJSONSchema(orderReportInput)
}

function refused(text: string): { success: false; text: string } {
  return { success: false, text }
}

export function pegolottiCodexOrdersTool(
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
        const input = orderReportInput.safeParse(call.arguments)
        if (!input.success) {
          return refused(
            'Indique un fournisseur reconnu et, si elle est connue, la commande exacte.'
          )
        }
        const { supplierId, orderId } = input.data
        const { isCurrent, caller, requestId } = scope.call(call)
        const expired = () =>
          refused('La conversation source a changé. Relance cette demande dans le profil actif.')
        if (!isCurrent()) {
          return expired()
        }
        const callerBot = principal()
        if (!callerBot || !hasPegolottiSupplierReadAccess(callerBot, supplierId)) {
          return refused('Autorise la lecture de ce fournisseur pour l’Assistant Pegolotti.')
        }
        try {
          const admitted = await caller()
          if (!admitted || !isCurrent()) {
            return expired()
          }
          const service = getPegolottiServiceForProfile(profileId)
          const history = await consultSupplierOrders(service, supplierId, orderId)
          if (!isCurrent()) {
            return expired()
          }
          if (!('fournisseur' in history) || !history.fournisseur) {
            return refused('L’historique des commandes de ce fournisseur est indisponible.')
          }
          if (orderId && (!('commande' in history) || !history.commande)) {
            return refused('Cette commande est introuvable chez ce fournisseur.')
          }
          const specialist = await prepareOrdersAssistant(profileId)
          if (!isCurrent()) {
            return expired()
          }
          if (specialist.paused || !hasPegolottiSupplierReadAccess(specialist, supplierId)) {
            return refused('Vérifie la disponibilité et l’accès fournisseur de l’Agent Commandes.')
          }
          await runtimeBotChats(runtime).ensure(specialist.id)
          if (!isCurrent()) {
            return expired()
          }
          const receipt = await delegatePegolottiOrderReport(
            { runtime, profileId, isCurrentProfile: isCurrent },
            { caller: admitted, requestId, supplierId, orderId, recipientBotId: specialist.id }
          )
          return {
            success: true,
            text: JSON.stringify({
              profileId,
              supplierId,
              orderId,
              supplierName: service.supplierName(supplierId),
              delegatorName: callerBot.name,
              recipientName: specialist.name,
              ...receipt
            })
          }
        } catch {
          return refused('La délégation Commandes est momentanément indisponible.')
        }
      }
    }
  }
}
