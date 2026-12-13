import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import {
  findPegolottiDocumentAssistant,
  hasPegolottiSupplierReadAccess
} from '../../shared/bots/pegolotti-supplier-access'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  delegatePegolottiNativeTask,
  type PegolottiNativeDelegationRequest,
  type PegolottiNativeDelegationScope
} from './pegolotti-native-delegation'

export function delegatePegolottiOrderReport(
  scope: PegolottiNativeDelegationScope,
  request: PegolottiNativeDelegationRequest & {
    supplierId: PegolottiLiveSupplierId
    orderId?: string
    recipientBotId: string
    context?: string
  }
) {
  const { supplierId, orderId, context } = request
  return delegatePegolottiNativeTask(scope, request, {
    key: 'pegolotti-order-report-v1',
    subject: JSON.stringify([supplierId, orderId ?? null]),
    marker: 'Pegolotti Commandes',
    objective: 'Suivi des commandes Pegolotti',
    title: `Suivi des commandes · ${supplierId}`,
    instructions: [
      ...(context ? [context] : []),
      `Appelle l’outil Pegolotti consulter_commandes_fournisseur avec ${JSON.stringify({ fournisseur: supplierId, commande: orderId })}.`,
      'Cette tâche est en lecture seule. Dans le rapport natif worker_done, précise la date, la source (portail ou facture) et, si elles sont disponibles, les références de la commande et de ses pièces. Pour un historique, indique le total local et la limite du relevé affiché. Signale les détails manquants et les erreurs de lecture.'
    ],
    dispatchPrefix: 'pegolotti-commandes',
    noRecipient: 'Ouvre la conversation de l’Agent Commandes pour lui confier cette demande.',
    notDispatched: 'Pegolotti n’a pas confirmé l’affectation de cette tâche à l’Agent Commandes.',
    participants: () => {
      const bots = scope.runtime.bots.list()
      const principal = botOfHomeWorkspace(bots, request.caller.workspaceId)
      const recipient = findPegolottiDocumentAssistant(bots, 'orders')
      if (principal?.pegolottiManagedRole !== 'main-assistant' || principal.paused) {
        throw new Error('La demande doit venir de l’Assistant Pegolotti.')
      }
      if (
        !recipient ||
        recipient.id !== request.recipientBotId ||
        recipient.paused ||
        recipient.firstRun ||
        recipient.agent !== 'codex' ||
        !isPegolottiAssistantPermissionMode(recipient.permissionMode)
      ) {
        throw new Error('L’Agent Commandes est indisponible dans ce profil.')
      }
      if (
        !hasPegolottiSupplierReadAccess(principal, supplierId) ||
        !hasPegolottiSupplierReadAccess(recipient, supplierId)
      ) {
        throw new Error('Les deux assistants doivent avoir accès aux commandes de ce fournisseur.')
      }
      return { principal, recipient }
    }
  })
}
