import { ipcMain } from 'electron'
import type { Bot } from '../../shared/bot-types'
import { pegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { findPegolottiSupplierAgent } from '../../shared/bots/pegolotti-supplier-access'
import { freeBotName } from '../../shared/bots/bot-template-view'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { pegolottiAssistantSeed } from '../bots/pegolotti-managed-soul'
import { mainProcessState as state } from './main-process-state'
import { prepareAssistantOnce } from './pegolotti-assistant-preparation'
import {
  pegolottiAssistantDefaults,
  requireActiveProfileId,
  requireAssistantRuntime
} from './pegolotti-assistant-provisioning'
import { requirePegolottiMainWindow as assertMainWindow } from './pegolotti-main-window'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

const supplierAgentInstructions = (supplierName: string): string =>
  `Tu es l’agent dédié au fournisseur ${supplierName}. Réponds sur son catalogue, ses prix, ses commandes et ses factures à partir des données que Pegolotti a lues pour ce seul fournisseur. Pour un autre fournisseur, le magasin ou la préparation de commande, renvoie vers l’Assistant Pegolotti. Cite les références que le restaurateur voit sur ses documents, leurs dates, unités et bases fiscales connues. Signale les données manquantes.`

export async function prepareSupplierAgent(
  profileId: string,
  supplierId: PegolottiLiveSupplierId
): Promise<Bot> {
  if (requireActiveProfileId() !== profileId) {
    throw new Error('Le profil Pegolotti a changé.')
  }
  const runtime = requireAssistantRuntime()
  return prepareAssistantOnce(profileId, `supplier-agent:${supplierId}`, async () => {
    const existing = findPegolottiSupplierAgent(runtime.bots.list(), supplierId)
    if (existing) {
      return existing
    }
    const supplier = getPegolottiServiceForProfile(profileId)
      .supplierDirectory()
      .find(({ id }) => id === supplierId)
    if (!supplier) {
      throw new Error('Ce fournisseur est indisponible dans le profil actif.')
    }
    const bot = await runtime.bots.create(
      {
        name: freeBotName(
          supplier.name,
          runtime.bots.list().map(({ name }) => name)
        ),
        agent: 'codex',
        permissionMode: pegolottiAssistantPermissionMode,
        seed: pegolottiAssistantSeed(supplierAgentInstructions(supplier.name))
      },
      {
        ...pegolottiAssistantDefaults,
        pegolottiManagedRole: 'supplier-agent',
        pegolottiConnectorReadAccess: { [supplierId]: true }
      }
    )
    if (requireActiveProfileId() !== profileId || state.runtime !== runtime) {
      throw new Error('Le profil Pegolotti a changé.')
    }
    return bot
  })
}

/** One agent per connected supplier, for the conversation list; off until the owner opts in. */
export async function syncSupplierAgents(profileId: string): Promise<Bot[]> {
  if (state.store?.getSettings().pegolottiConversations !== true) {
    return []
  }
  const agents: Bot[] = []
  for (const supplierId of getPegolottiServiceForProfile(profileId).liveSupplierIds()) {
    agents.push(await prepareSupplierAgent(profileId, supplierId))
  }
  return agents
}

export function registerPegolottiSupplierAgentIpc(): void {
  ipcMain.handle('pegolotti:prepareSupplierAgent', (event, supplierId: unknown) => {
    assertMainWindow(event)
    if (!isPegolottiLiveSupplierId(supplierId)) {
      throw new Error('Ce fournisseur est indisponible dans le profil actif.')
    }
    return prepareSupplierAgent(requireActiveProfileId(), supplierId)
  })
  ipcMain.handle('pegolotti:syncSupplierAgents', (event) => {
    assertMainWindow(event)
    return syncSupplierAgents(requireActiveProfileId())
  })
}
