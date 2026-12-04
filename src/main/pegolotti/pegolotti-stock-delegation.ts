import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { findPegolottiStocksAssistant } from '../../shared/bots/pegolotti-stocks-role'
import {
  delegatePegolottiNativeTask,
  type PegolottiNativeDelegationRequest,
  type PegolottiNativeDelegationScope
} from './pegolotti-native-delegation'

export function delegatePegolottiStockReport(
  scope: PegolottiNativeDelegationScope,
  request: PegolottiNativeDelegationRequest & {
    productId: string
    productName: string
    history: boolean
    recipientBotId: string
  }
) {
  const { productId, productName, history } = request
  return delegatePegolottiNativeTask(scope, request, {
    key: 'pegolotti-stock-report-v1',
    subject: JSON.stringify([productId, history]),
    marker: 'Pegolotti Stocks',
    objective: 'Suivi du registre de stock Pegolotti',
    title: `Stock · ${productName}`,
    instructions: [
      `Appelle l’outil Pegolotti consulter_stock_article avec ${JSON.stringify({ productId })}.`,
      history
        ? 'Dans ton rapport worker_done, indique le solde, l’unité, la date du dernier comptage et les derniers mouvements du registre avec leur date. Signale les données manquantes et la présence de mouvements plus anciens.'
        : 'Dans ton rapport worker_done, indique le solde, l’unité et la date du dernier comptage si disponible. Distingue un solde nul d’un inventaire manquant ou à vérifier.',
      'Le rapport se fonde sur le registre local. Ne prépare aucune correction pour cette tâche.'
    ],
    dispatchPrefix: 'pegolotti-stocks',
    noRecipient: 'Ouvre la conversation de l’Agent Stocks pour lui confier ce suivi.',
    notDispatched: 'Le suivi de cet article n’a pas pu être confié à l’Agent Stocks.',
    participants: () => {
      const bots = scope.runtime.bots.list()
      const principal = botOfHomeWorkspace(bots, request.caller.workspaceId)
      const recipient = findPegolottiStocksAssistant(bots)
      if (principal?.pegolottiManagedRole !== 'main-assistant' || principal.paused) {
        throw new Error('La demande doit venir de l’Assistant Pegolotti.')
      }
      if (
        !recipient ||
        recipient.id !== request.recipientBotId ||
        recipient.paused ||
        recipient.agent !== 'codex' ||
        !isPegolottiAssistantPermissionMode(recipient.permissionMode)
      ) {
        throw new Error('L’Agent Stocks est indisponible dans ce profil.')
      }
      return { principal, recipient }
    }
  })
}
