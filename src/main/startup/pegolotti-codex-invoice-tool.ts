import { translateMain } from '../i18n/main-i18n'
import { z } from 'zod'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import { PEGOLOTTI_DELEGATE_INVOICE_PROGRESS_TOOL } from '../../shared/pegolotti-supplier-chat'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { runtimeBotChats } from '../bots/bot-chat-session'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { delegatePegolottiInvoiceProgress } from '../pegolotti/pegolotti-invoice-delegation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { prepareInvoicesAssistant } from './pegolotti-assistant-provisioning'
import { publishPegolottiInvoiceDelegationRecorded } from './pegolotti-invoice-delegation-ipc'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'

const invoiceProgressInput = z.strictObject({ supplierId: pegolottiLiveSupplierIdSchema })
const descriptor = {
  name: PEGOLOTTI_DELEGATE_INVOICE_PROGRESS_TOOL,
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.invoice.tool.af99efec31',
      "Delegate checking a supplier's invoice progress to the Invoice Agent. Return the task and its assignment. The specialist sends the consultation result afterwards."
    )
  },
  inputSchema: z.toJSONSchema(invoiceProgressInput)
}

function refused(text: string): { success: false; text: string } {
  return { success: false, text }
}

export function pegolottiCodexInvoiceTool(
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
        const input = invoiceProgressInput.safeParse(call.arguments)
        if (!input.success) {
          return refused('Indique un fournisseur reconnu dans Pegolotti.')
        }
        const { isCurrent, caller, requestId } = scope.call(call)
        const { supplierId } = input.data
        if (!isCurrent()) {
          return refused('Cette conversation a changé. Renvoie la demande depuis le profil actif.')
        }
        const callerBot = principal()
        if (!callerBot || !hasPegolottiSupplierReadAccess(callerBot, supplierId)) {
          return refused('Cette conversation ne peut pas consulter les factures de ce fournisseur.')
        }
        try {
          const admitted = await caller()
          if (!admitted) {
            return refused('La conversation source a changé. Relance cette demande.')
          }
          const service = getPegolottiServiceForProfile(profileId)
          if (!service.liveSupplierIds().includes(supplierId)) {
            return refused('Ce fournisseur est indisponible dans le profil Pegolotti actif.')
          }
          const supplierName = service.supplierName(supplierId)
          const specialist = await prepareInvoicesAssistant(profileId)
          if (
            !isCurrent() ||
            specialist.paused ||
            !hasPegolottiSupplierReadAccess(specialist, supplierId)
          ) {
            return refused('L’Agent Factures est indisponible pour ce fournisseur.')
          }
          await runtimeBotChats(runtime).ensure(specialist.id)
          if (!isCurrent()) {
            return refused('La conversation source a changé. Relance cette demande.')
          }
          const receipt = await delegatePegolottiInvoiceProgress(
            {
              runtime,
              profileId,
              isCurrentProfile: isCurrent,
              hasSupplier: (id) => service.liveSupplierIds().includes(id),
              recordAssignment: async (assignment) => {
                if (await service.invoiceDelegations.record(supplierId, assignment)) {
                  publishPegolottiInvoiceDelegationRecorded(profileId)
                }
              }
            },
            { caller: admitted, requestId, supplierId, recipientBotId: specialist.id }
          )
          return {
            success: true,
            text: JSON.stringify({
              profileId,
              supplierId,
              supplierName,
              delegatorName: callerBot.name,
              recipientName: specialist.name,
              ...receipt
            })
          }
        } catch {
          return refused('La délégation Factures est momentanément indisponible.')
        }
      }
    }
  }
}
