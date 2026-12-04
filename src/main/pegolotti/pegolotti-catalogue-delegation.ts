import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import {
  findPegolottiSuppliersAssistant,
  hasPegolottiSupplierReadAccess
} from '../../shared/bots/pegolotti-supplier-access'
import {
  PEGOLOTTI_SEARCH_CATALOGUE_TOOL,
  type PegolottiCatalogueSearchInput
} from '../../shared/pegolotti-catalogue-search'
import {
  delegatePegolottiNativeTask,
  type PegolottiNativeDelegationRequest,
  type PegolottiNativeDelegationScope
} from './pegolotti-native-delegation'

export function delegatePegolottiCatalogueSearch(
  scope: PegolottiNativeDelegationScope,
  request: PegolottiNativeDelegationRequest & {
    search: PegolottiCatalogueSearchInput
    recipientBotId: string
  }
) {
  const { search } = request
  return delegatePegolottiNativeTask(scope, request, {
    key: 'pegolotti-catalogue-search-v1',
    subject: JSON.stringify(search),
    marker: 'Pegolotti Catalogue',
    objective: 'Rechercher dans les catalogues Pegolotti',
    title: `Recherche catalogue · ${search.fournisseur}`,
    instructions: [
      `Appelle l’outil Pegolotti ${PEGOLOTTI_SEARCH_CATALOGUE_TOOL} avec ${JSON.stringify(search)}.`,
      'Rapporte via worker_done les références trouvées, leur variante, leur colisage et leur disponibilité relevée. Cite le prix avec sa base fiscale connue, sa date et sa source. Signale la couverture partielle et les champs manquants. Cette tâche consiste uniquement à lire le catalogue enregistré.'
    ],
    dispatchPrefix: 'pegolotti-catalogue',
    noRecipient: 'Ouvre la conversation de l’Agent Fournisseurs pour lui confier cette recherche.',
    notDispatched: 'La recherche catalogue n’a pas pu être confiée à l’Agent Fournisseurs.',
    participants: () => {
      const bots = scope.runtime.bots.list()
      const principal = botOfHomeWorkspace(bots, request.caller.workspaceId)
      const recipient = findPegolottiSuppliersAssistant(bots)
      if (principal?.pegolottiManagedRole !== 'main-assistant' || principal.paused) {
        throw new Error('La demande doit venir de l’Assistant Pegolotti.')
      }
      if (
        !recipient ||
        recipient.id !== request.recipientBotId ||
        recipient.paused ||
        recipient.agent !== 'codex' ||
        !isPegolottiAssistantPermissionMode(recipient.permissionMode) ||
        !hasPegolottiSupplierReadAccess(principal, search.fournisseur) ||
        !hasPegolottiSupplierReadAccess(recipient, search.fournisseur)
      ) {
        throw new Error(
          'Les deux assistants doivent être disponibles et autorisés à lire ce catalogue.'
        )
      }
      return { principal, recipient }
    }
  })
}
