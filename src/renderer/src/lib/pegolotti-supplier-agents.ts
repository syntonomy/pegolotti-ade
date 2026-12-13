import { useAppStore } from '@/store'
import { isPegolottiLiveSupplierId, type PegolottiSupplierId } from '../../../shared/pegolotti'
import { isPegolottiAssistantPermissionMode } from '../../../shared/bots/pegolotti-assistant-permissions'
import { openPegolottiAssistantChat } from './pegolotti-assistant-chat'

export async function openPegolottiSupplierAgent(
  supplierId: PegolottiSupplierId,
  supplierName: string
): Promise<void> {
  const api = window.api.pegolotti
  const profileId = useAppStore.getState().activeOrcaProfileId
  if (!api || !profileId || !isPegolottiLiveSupplierId(supplierId)) {
    throw new Error('L’Agent Veille est indisponible.')
  }
  const bot = await api.preparePriceWatchAssistant()
  const current = useAppStore.getState()
  if (current.orcaProfileSwitching || current.activeOrcaProfileId !== profileId) {
    throw new Error('Le profil Pegolotti a changé.')
  }
  if (
    bot.paused ||
    bot.agent !== 'codex' ||
    !isPegolottiAssistantPermissionMode(bot.permissionMode)
  ) {
    throw new Error('L’Agent Veille est en pause ou sa configuration Codex a changé.')
  }
  const draft = `Consulte les derniers prix de ${supplierName} (fournisseur ${supplierId}) et indique les variations que tu peux documenter.`
  if (!(await openPegolottiAssistantChat(bot, draft))) {
    throw new Error('La conversation de l’Agent Veille n’a pas pu s’ouvrir.')
  }
}
