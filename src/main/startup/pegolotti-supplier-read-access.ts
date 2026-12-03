import { ipcMain } from 'electron'
import { requirePegolottiMainWindow as assertMainWindow } from './pegolotti-main-window'
import type { Bot } from '../../shared/bot-types'
import { PEGOLOTTI_PRODUCTS_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import {
  canSetPegolottiSupplierReadAccess,
  hasPegolottiSupplierReadAccess
} from '../../shared/bots/pegolotti-supplier-access'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { advanceBotToolsEpoch } from '../bots/bot-tools-revision'
import { mainProcessState as state } from './main-process-state'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { requestPegolottiProductReview } from './pegolotti-product-review'

export async function setSupplierReadAccess(
  profileId: string,
  botId: string,
  supplierId: PegolottiLiveSupplierId,
  enabled: boolean
): Promise<Bot> {
  return setSupplierReadAccessFor(profileId, botId, [supplierId], enabled)
}

export async function setSupplierReadAccessFor(
  profileId: string,
  botId: string,
  supplierIds: readonly PegolottiLiveSupplierId[],
  enabled: boolean,
  validate?: (bot: Bot) => void
): Promise<Bot> {
  const service = getPegolottiServiceForProfile(profileId)
  const controller = state.runtime?.bots
  const bot = controller?.list().find((entry) => entry.id === botId)
  if (!controller?.enabled() || !bot) {
    throw new Error('Cet accès fournisseur ne peut pas être modifié ici.')
  }
  const workspace = state.store?.getFolderWorkspace(bot.folderWorkspaceId)
  if (!workspace?.folderPath || workspace.connectionId) {
    throw new Error('L’agent fournisseur doit être sur cet ordinateur.')
  }
  function assertValid(current: Bot): void {
    if (
      getPegolottiServiceForProfile(profileId) !== service ||
      state.runtime?.bots !== controller ||
      !controller?.enabled() ||
      current.folderWorkspaceId !== bot?.folderWorkspaceId ||
      !canSetPegolottiSupplierReadAccess(current, enabled)
    ) {
      throw new Error('Cet accès fournisseur ne peut pas être modifié ici.')
    }
    if (supplierIds.some((id) => !service.liveSupplierIds().includes(id))) {
      throw new Error('Ce connecteur fournisseur est indisponible.')
    }
    validate?.(current)
  }
  assertValid(bot)
  if (supplierIds.every((id) => hasPegolottiSupplierReadAccess(bot, id) === enabled)) {
    return bot
  }
  const updated = await controller.update(bot.id, (current) => {
    assertValid(current)
    return {
      pegolottiConnectorReadAccess: {
        ...current.pegolottiConnectorReadAccess,
        ...Object.fromEntries(supplierIds.map((id) => [id, enabled]))
      }
    }
  })
  getPegolottiServiceForProfile(profileId)
  advanceBotToolsEpoch(workspace.folderPath)
  if (enabled && bot.templateId === PEGOLOTTI_PRODUCTS_TEMPLATE) {
    requestPegolottiProductReview(profileId)
  }
  return updated
}

export function registerPegolottiSupplierReadAccessIpc(): void {
  ipcMain.handle(
    'pegolotti:setSupplierAgentAccess',
    async (event, botId: unknown, enabled: unknown, supplierId: unknown) => {
      assertMainWindow(event)
      if (
        typeof botId !== 'string' ||
        botId.length > 128 ||
        typeof enabled !== 'boolean' ||
        !isPegolottiLiveSupplierId(supplierId)
      ) {
        throw new Error('Agent fournisseur invalide.')
      }
      const profileId = state.activeOrcaProfile?.profile.id
      if (!profileId) {
        throw new Error('Le profil Pegolotti est en cours de démarrage.')
      }
      await setSupplierReadAccess(profileId, botId, supplierId, enabled)
    }
  )
}
