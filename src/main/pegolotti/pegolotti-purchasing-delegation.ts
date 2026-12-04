import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import type { Bot } from '../../shared/bot-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import {
  findPegolottiPurchasingAssistant,
  hasPegolottiSupplierReadAccess
} from '../../shared/bots/pegolotti-supplier-access'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  delegatePegolottiNativeTask,
  type PegolottiNativeDelegationReceipt,
  type PegolottiNativeDelegationRequest,
  type PegolottiNativeDelegationScope
} from './pegolotti-native-delegation'

type DraftAuthority = {
  revision: string
  hasNeeds: boolean
  suppliers: PegolottiLiveSupplierId[]
}

export type PegolottiPurchasingDelegationScope = PegolottiNativeDelegationScope & {
  readPreparation: () => DraftAuthority
  hasSupplier: (id: PegolottiLiveSupplierId) => boolean
}

export type PegolottiPurchasingDelegationRequest = PegolottiNativeDelegationRequest & {
  recipientBotId: string
  draftRevision: string
}

export class PegolottiPurchasingDelegationError extends Error {}

export function requireAuthorizedPreparation(
  scope: PegolottiPurchasingDelegationScope,
  request: PegolottiPurchasingDelegationRequest
): { principal: Bot; recipient: Bot } {
  const bots = scope.runtime.bots.list()
  const principal = botOfHomeWorkspace(bots, request.caller.workspaceId)
  if (principal?.pegolottiManagedRole !== 'main-assistant' || principal.paused) {
    throw new PegolottiPurchasingDelegationError(
      'La demande doit venir d’une conversation de l’Assistant Pegolotti.'
    )
  }
  const recipient = findPegolottiPurchasingAssistant(bots)
  if (
    !recipient ||
    recipient.id !== request.recipientBotId ||
    recipient.paused ||
    recipient.agent !== 'codex' ||
    !isPegolottiAssistantPermissionMode(recipient.permissionMode)
  ) {
    throw new PegolottiPurchasingDelegationError('L’Agent Achats est indisponible dans ce profil.')
  }
  const draft = scope.readPreparation()
  if (!draft.hasNeeds || draft.revision !== request.draftRevision) {
    throw new PegolottiPurchasingDelegationError(
      'La préparation enregistrée a changé ou ne contient aucun besoin.'
    )
  }
  if (
    !draft.suppliers.every(
      (id) =>
        scope.hasSupplier(id) &&
        hasPegolottiSupplierReadAccess(principal, id) &&
        hasPegolottiSupplierReadAccess(recipient, id)
    )
  ) {
    throw new PegolottiPurchasingDelegationError(
      'Les deux assistants doivent avoir accès aux fournisseurs de cette préparation.'
    )
  }
  return { principal, recipient }
}

export function delegatePegolottiPurchasingPreparation(
  scope: PegolottiPurchasingDelegationScope,
  request: PegolottiPurchasingDelegationRequest
): Promise<PegolottiNativeDelegationReceipt> {
  const revision = request.draftRevision
  return delegatePegolottiNativeTask(scope, request, {
    key: 'pegolotti-purchasing-preparation-v1',
    subject: revision,
    marker: 'Pegolotti Achats',
    objective: 'Préparation de commande Pegolotti',
    title: 'Calculer la préparation de Mon magasin',
    instructions: [
      `Calcule avec l’outil Pegolotti calculer_preparation_commande et ${JSON.stringify({ revision })}.`,
      'Dans worker_done, indique l’identifiant du reçu retourné, le statut du calcul, les besoins non couverts et les conditions à vérifier. Si la révision, le profil ou les accès nécessaires ont changé, signale l’échec avec sa raison. La carte du résultat permet au restaurateur de vérifier et de confirmer les paniers dans la conversation.'
    ],
    dispatchPrefix: 'pegolotti-achats',
    noRecipient: 'Ouvre la conversation de l’Agent Achats pour lui confier cette préparation.',
    notDispatched: 'Pegolotti n’a pas confirmé l’affectation de la préparation à l’Agent Achats.',
    participants: () => requireAuthorizedPreparation(scope, request)
  })
}
