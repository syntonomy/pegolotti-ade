import {
  disposePegolottiProfileService,
  preparePegolottiProfileService,
  readReadyPegolottiProfileService,
  readConnectorLease
} from './pegolotti-profile-service-owner'
export { startPegolottiMonitoring } from './pegolotti-profile-service-owner'
import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'

import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { Store } from '../persistence/loading-store/store'

import type { PegolottiService } from '../pegolotti'

import { createSupplierAutomation, readSupplierAutomation } from '../pegolotti/supplier-automation'
import { initializeSupplierNativeSchedules } from '../pegolotti/supplier-native-schedules'
import { bindSupplierAutomationDispatch } from '../pegolotti/supplier-automation-dispatch'
import { runSupplierCollectionNow } from '../pegolotti/supplier-collection-now'
import { registerPegolottiSupplierCollectionIpc } from './pegolotti-supplier-collection-ipc'
import { mainProcessState as state } from './main-process-state'
import { registerPegolottiMissionsIpc } from './pegolotti-missions-ipc'
import { registerPegolottiInvoiceImportIpc } from './pegolotti-invoice-import-ipc'
import { registerPegolottiInvoiceInboxIpc } from './pegolotti-invoice-inbox-ipc'
import { registerPegolottiInvoiceChatAttachmentIpc } from './pegolotti-invoice-chat-attachment-ipc'
import { registerPegolottiInvoiceChatImportIpc } from './pegolotti-invoice-chat-import-ipc'
import { registerPegolottiInvoiceDelegationIpc } from './pegolotti-invoice-delegation-ipc'
import { registerPegolottiInvoiceCadenceIpc } from './pegolotti-invoice-cadence-ipc'
import { registerPegolottiCatalogueIpc } from './pegolotti-catalogue-ipc'
import { registerPegolottiSupplierDiscoveryIpc } from './pegolotti-supplier-discovery-ipc'
import { registerPegolottiAiSharingIpc } from './pegolotti-ai-sharing-ipc'
import { registerPegolottiAgentAutoWorkIpc } from './pegolotti-agent-auto-work-ipc'
import { registerPegolottiBackgroundCollectionIpc } from './pegolotti-background-collection-ipc'

import { registerPegolottiPurchaseRecordsIpc } from './pegolotti-purchase-records-ipc'
import { registerPegolottiRestaurantStoreIpc } from './pegolotti-restaurant-store-ipc'
import { registerPegolottiBasketIpc } from './pegolotti-basket-ipc'
import { registerPegolottiDemoBasketIpc } from './pegolotti-demo-basket-ipc'
import { registerPegolottiDeclaredCommercialConditionsIpc } from './pegolotti-declared-commercial-conditions-ipc'

import { registerPegolottiLogsIpc } from './pegolotti-logs-ipc'
import { registerPegolottiCommercialExtensionsIpc } from './pegolotti-commercial-extensions-ipc'

import { registerPegolottiRecipeArchiveIpc } from './pegolotti-recipe-archive-ipc'
import { registerPegolottiRestaurantMenuIpc } from './pegolotti-restaurant-menu-ipc'
import { registerPegolottiWhatsAppIpc } from './pegolotti-whatsapp-ipc'
import { registerPegolottiSupplierCredentialsIpc } from './pegolotti-supplier-credentials-ipc'
import { registerPegolottiPosSandboxIpc } from './pegolotti-pos-sandbox-ipc'

import { requirePegolottiMainWindow } from './pegolotti-main-window'

import { publishPegolottiSupplierChange } from './pegolotti-supplier-change'

import {
  pauseUnavailableSupplierSchedules,
  registerPegolottiConnectorLifecycleIpc
} from './pegolotti-connector-lifecycle-ipc'
import { registerPegolottiWebPairingIpc } from './pegolotti-web-pairing'
import { registerPegolottiBrowserExtensionIpc } from './pegolotti-browser-extension-ipc'
import {
  getPegolottiServiceForProfile,
  installPegolottiProfileService,
  runPegolottiSupplierNow
} from './pegolotti-profile-service'

export { getPegolottiServiceForProfile, runPegolottiSupplierNow } from './pegolotti-profile-service'

export async function preparePegolottiSupplierAutomations(store: Store): Promise<void> {
  if (store.isPegolottiDesktopProfile()) {
    const service = await preparePegolottiProfileService(false)
    await service.ready
    if (service !== (await preparePegolottiProfileService(false))) {
      throw new Error('Le profil Pegolotti a changé pendant le démarrage.')
    }
    await pauseUnavailableSupplierSchedules(store, service)
    await initializeSupplierNativeSchedules(store, service)
  }
}

export const {
  dispatch: dispatchPegolottiSupplierCollection,
  recover: recoverPegolottiSupplierCollection
} = bindSupplierAutomationDispatch(
  () => state.store,
  () => readReadyPegolottiProfileService()
)

async function runSupplierNow(profileId: string, supplierId: PegolottiLiveSupplierId) {
  const service = getPegolottiServiceForProfile(profileId)
  await service.ready
  if (getPegolottiServiceForProfile(profileId) !== service) {
    throw new Error('Le profil Pegolotti a changé avant la collecte.')
  }
  const { store, runtime } = state
  return runSupplierCollectionNow(supplierId, {
    store,
    service,
    runAutomationNow: runtime ? (id) => runtime.runAutomationNow(id) : undefined,
    isCurrentProfile: () =>
      readConnectorLease(profileId)?.service === service &&
      state.activeOrcaProfile?.profile.id === profileId &&
      state.store === store &&
      state.runtime === runtime
  })
}

function fromMainWindow(event: IpcMainInvokeEvent, _start = true): PegolottiService {
  requirePegolottiMainWindow(event)
  return readReadyPegolottiProfileService()
}

function supplierId(value: unknown): PegolottiLiveSupplierId {
  if (isPegolottiLiveSupplierId(value)) {
    return value
  }
  throw new Error('Fournisseur inconnu.')
}

export function registerPegolottiIpc(): void {
  registerPegolottiAiSharingIpc()
  installPegolottiProfileService(
    readReadyPegolottiProfileService,
    runSupplierNow,
    preparePegolottiProfileService
  )
  registerPegolottiSupplierCollectionIpc(
    (profileId) => readConnectorLease(profileId)?.service ?? null,
    runPegolottiSupplierNow
  )
  registerPegolottiMissionsIpc()
  registerPegolottiAgentAutoWorkIpc()
  registerPegolottiBackgroundCollectionIpc()
  registerPegolottiInvoiceImportIpc(requirePegolottiMainWindow, getPegolottiServiceForProfile)
  registerPegolottiInvoiceInboxIpc(requirePegolottiMainWindow)
  registerPegolottiInvoiceChatAttachmentIpc()
  registerPegolottiInvoiceChatImportIpc(getPegolottiServiceForProfile)
  registerPegolottiInvoiceDelegationIpc((id) => readConnectorLease(id)?.service ?? null)
  registerPegolottiInvoiceCadenceIpc(fromMainWindow)
  registerPegolottiCatalogueIpc(fromMainWindow)
  registerPegolottiRecipeArchiveIpc(fromMainWindow)
  registerPegolottiRestaurantMenuIpc(fromMainWindow)
  registerPegolottiWhatsAppIpc()
  registerPegolottiSupplierCredentialsIpc(readConnectorLease)
  registerPegolottiPosSandboxIpc()
  registerPegolottiPurchaseRecordsIpc(fromMainWindow)
  registerPegolottiRestaurantStoreIpc(fromMainWindow)
  registerPegolottiSupplierDiscoveryIpc(fromMainWindow)
  registerPegolottiBasketIpc(fromMainWindow)
  registerPegolottiDemoBasketIpc()
  registerPegolottiDeclaredCommercialConditionsIpc(fromMainWindow)
  registerPegolottiLogsIpc(requirePegolottiMainWindow)
  registerPegolottiCommercialExtensionsIpc()
  registerPegolottiConnectorLifecycleIpc(readConnectorLease)
  registerPegolottiWebPairingIpc()
  registerPegolottiBrowserExtensionIpc()
  ipcMain.handle('pegolotti:supplierAutomation', (event, id: unknown) =>
    fromMainWindow(event).readSupplierAutomation(supplierId(id))
  )
  ipcMain.handle('pegolotti:connect', (event, id: unknown) =>
    fromMainWindow(event).connect(supplierId(id))
  )
  ipcMain.handle('pegolotti:checkConnection', (event, id: unknown) =>
    fromMainWindow(event).checkConnection(supplierId(id))
  )
  ipcMain.handle('pegolotti:setMonitoring', async (event, id: unknown, enabled: unknown) => {
    if (typeof enabled !== 'boolean') {
      throw new Error('État de surveillance invalide.')
    }
    const service = fromMainWindow(event)
    const supplier = supplierId(id)
    const store = state.store
    const native = store && readSupplierAutomation(store, supplier)
    if (!native && !service.hasMigratedSupplierScheduler(supplier)) {
      return service.setMonitoring(supplier, enabled)
    }
    const profileId = state.activeOrcaProfile?.profile.id
    if (!state.runtime || !store || !profileId) {
      throw new Error('Le suivi fournisseur est en cours de démarrage.')
    }
    if (native) {
      await state.runtime.updateAutomation(native.id, { enabled })
    } else if (enabled) {
      createSupplierAutomation(store, supplier, true, service.supplierName(supplier))
      await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
      state.runtime.notifyAutomationsChanged({ reason: 'definition' })
    }
    publishPegolottiSupplierChange(profileId, supplier)
    return service.snapshot()
  })
  app.on('will-quit', disposePegolottiProfileService)
}
