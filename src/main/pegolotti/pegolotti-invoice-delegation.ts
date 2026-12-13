import type { Bot } from '../../shared/bot-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import {
  hasPegolottiSupplierReadAccess,
  isPegolottiInvoicesAssistant
} from '../../shared/bots/pegolotti-supplier-access'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  delegatePegolottiNativeTask,
  type PegolottiNativeDelegationReceipt,
  type PegolottiNativeDelegationRequest,
  type PegolottiNativeDelegationScope
} from './pegolotti-native-delegation'

export type PegolottiInvoiceDelegationScope = PegolottiNativeDelegationScope & {
  hasSupplier: (supplierId: PegolottiLiveSupplierId) => boolean
}

export type PegolottiInvoiceDelegationRequest = PegolottiNativeDelegationRequest & {
  recipientBotId: string
  supplierId: PegolottiLiveSupplierId
  context?: string
}

export type PegolottiInvoiceDelegationReceipt = PegolottiNativeDelegationReceipt

function requireAuthorizedBots(
  scope: PegolottiInvoiceDelegationScope,
  request: PegolottiInvoiceDelegationRequest
): { principal: Bot; recipient: Bot } {
  if (!isPegolottiLiveSupplierId(request.supplierId) || !scope.hasSupplier(request.supplierId)) {
    throw new Error('Ce fournisseur est indisponible dans le profil Pegolotti actif.')
  }
  const bots = scope.runtime.bots.list()
  const principal = botOfHomeWorkspace(bots, request.caller.workspaceId)
  if (principal?.pegolottiManagedRole !== 'main-assistant' || principal.paused) {
    throw new Error('La demande doit venir d’une conversation de l’Assistant Pegolotti.')
  }
  const recipient = bots.find((bot) => bot.id === request.recipientBotId)
  if (
    !recipient ||
    recipient.paused ||
    recipient.firstRun ||
    !isPegolottiInvoicesAssistant(recipient)
  ) {
    throw new Error('L’Agent Factures est indisponible dans ce profil.')
  }
  if (
    !hasPegolottiSupplierReadAccess(principal, request.supplierId) ||
    !hasPegolottiSupplierReadAccess(recipient, request.supplierId)
  ) {
    throw new Error('Les deux assistants doivent avoir accès aux factures de ce fournisseur.')
  }
  return { principal, recipient }
}

export function delegatePegolottiInvoiceProgress(
  scope: PegolottiInvoiceDelegationScope,
  request: PegolottiInvoiceDelegationRequest
): Promise<PegolottiInvoiceDelegationReceipt> {
  const { supplierId, context } = request
  return delegatePegolottiNativeTask(scope, request, {
    key: 'pegolotti-invoice-progress-v1',
    subject: supplierId,
    marker: 'Pegolotti Factures',
    objective: 'Suivi des factures Pegolotti',
    title: `Avancement de l’analyse des factures · ${supplierId}`,
    instructions: [
      ...(context ? [context] : []),
      `Appelle l’outil Pegolotti etat_analyse_factures_fournisseur avec ${JSON.stringify({ fournisseur: supplierId })}.`,
      'Cette tâche consulte les données locales. Dans le rapport natif worker_done de cette tâche, indique le fournisseur et les nombres retournés pour les PDF, les lectures complètes, partielles, indisponibles, en attente et les commandes reconstituées. Si le résultat est indisponible, signale l’échec avec sa raison.'
    ],
    dispatchPrefix: 'pegolotti-factures',
    noRecipient: 'Ouvrez la conversation de l’Agent Factures pour lui confier cette demande.',
    notDispatched: 'Pegolotti n’a pas confirmé l’affectation de cette tâche à l’Agent Factures.',
    participants: () => requireAuthorizedBots(scope, request)
  })
}
