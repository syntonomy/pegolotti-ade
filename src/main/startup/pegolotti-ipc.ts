import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { Store } from '../persistence/loading-store/store'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { PegolottiService } from '../pegolotti'
import { releaseConnectorPortalsForProfile } from '../pegolotti/connector-portal-onboarding'
import { followSupplierConnectorDeployments } from '../pegolotti/supplier-connector-deployments'
import { openPegolottiSupplierConnectors } from '../pegolotti/supplier-connectors'
import {
  bindNativeSupplierSchedules,
  createSupplierAutomation,
  readSupplierAutomation
} from '../pegolotti/supplier-automation'
import { initializeSupplierNativeSchedules } from '../pegolotti/supplier-native-schedules'
import { bindSupplierAutomationDispatch } from '../pegolotti/supplier-automation-dispatch'
import { runSupplierCollectionNow } from '../pegolotti/supplier-collection-now'
import { registerPegolottiSupplierCollectionIpc } from './pegolotti-supplier-collection-ipc'
import { mainProcessState as state } from './main-process-state'
import { registerPegolottiMissionsIpc } from './pegolotti-missions-ipc'
import { registerPegolottiInvoiceImportIpc } from './pegolotti-invoice-import-ipc'
import { registerPegolottiInvoiceChatAttachmentIpc } from './pegolotti-invoice-chat-attachment-ipc'
import { registerPegolottiInvoiceChatImportIpc } from './pegolotti-invoice-chat-import-ipc'
import { registerPegolottiInvoiceDelegationIpc } from './pegolotti-invoice-delegation-ipc'
import { registerPegolottiInvoiceCadenceIpc } from './pegolotti-invoice-cadence-ipc'
import { registerPegolottiCatalogueIpc } from './pegolotti-catalogue-ipc'
import {
  publishPegolottiDiscoveryChange,
  registerPegolottiSupplierDiscoveryIpc
} from './pegolotti-supplier-discovery-ipc'
import { resumePegolottiDiscoveryWatch } from './pegolotti-discovery-watch'
import {
  publishPegolottiInvoiceAnalysisActivity,
  readPegolottiInvoiceAnalysisUpdate,
  registerPegolottiPurchaseRecordsIpc
} from './pegolotti-purchase-records-ipc'
import {
  registerPegolottiRestaurantStoreIpc,
  resumePegolottiProductProposalCompletions
} from './pegolotti-restaurant-store-ipc'
import {
  publishPegolottiBasketDraftChange,
  registerPegolottiBasketIpc
} from './pegolotti-basket-ipc'
import { registerPegolottiDemoBasketIpc } from './pegolotti-demo-basket-ipc'
import { registerPegolottiDeclaredCommercialConditionsIpc } from './pegolotti-declared-commercial-conditions-ipc'
import { currentPegolottiLogs, registerPegolottiLogsIpc } from './pegolotti-logs-ipc'
import { registerPegolottiCommercialExtensionsIpc } from './pegolotti-commercial-extensions-ipc'
import { preparePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { registerPegolottiRecipeArchiveIpc } from './pegolotti-recipe-archive-ipc'
import {
  closePegolottiRestaurantMenuSource,
  registerPegolottiRestaurantMenuIpc
} from './pegolotti-restaurant-menu-ipc'
import {
  registerPegolottiWhatsAppIpc,
  startPegolottiWhatsApp,
  stopPegolottiWhatsApp
} from './pegolotti-whatsapp-ipc'
import { registerPegolottiPosSandboxIpc } from './pegolotti-pos-sandbox-ipc'
import { publishPegolottiLogs, resumePegolottiIncidentTasks } from './pegolotti-incident-dispatch'
import {
  startPegolottiConnectorActivation,
  stopPegolottiConnectorActivation
} from './pegolotti-connector-activation'
import {
  requestPegolottiProductReview,
  stopPegolottiProductReview
} from './pegolotti-product-review'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'
import { bindPegolottiMobileSuppliers } from '../runtime/rpc/methods/pegolotti-mobile'
import { readPegolottiWebActivity } from './pegolotti-web-activity'
import { publishPegolottiSupplierChange } from './pegolotti-supplier-change'
import { publishPegolottiWebActivityChange } from './pegolotti-web-activity-change'
import { bindPegolottiMetroInvoiceBackfill } from '../runtime/rpc/methods/pegolotti-metro-invoice-backfill'
import {
  pauseUnavailableSupplierSchedules,
  provisionConnectedSupplier,
  registerPegolottiConnectorLifecycleIpc
} from './pegolotti-connector-lifecycle-ipc'
import { registerPegolottiWebPairingIpc } from './pegolotti-web-pairing'

let active:
  | {
      profileId: string
      service: PegolottiService
      deployment: ReturnType<typeof followSupplierConnectorDeployments>
      updatingSchedules: Set<PegolottiLiveSupplierId>
      closeSessions: () => void
    }
  | undefined

function disposeActive(): void {
  closePegolottiRestaurantMenuSource()
  stopPegolottiConnectorActivation()
  stopPegolottiProductReview()
  stopPegolottiWhatsApp()
  active?.service.stop()
  active?.closeSessions()
  active = undefined
}

const readConnectorLease = (profileId: string) =>
  active?.profileId === profileId ? active : undefined

function currentService(start = true): PegolottiService {
  const profileId = requirePegolottiActiveProfile()
  if (active?.profileId !== profileId) {
    disposeActive()
    const logs = currentPegolottiLogs()
    let closeSessions: (() => void) | undefined
    try {
      const directory = join(getOrcaProfileDirectory(profileId), 'pegolotti-ade')
      const connectors = openPegolottiSupplierConnectors(profileId, directory)
      closeSessions = connectors.close
      const service = new PegolottiService(
        directory,
        connectors.adapters,
        (id) => publishPegolottiSupplierChange(profileId, id),
        logs.report,
        (id) =>
          provisionConnectedSupplier(profileId, id, readConnectorLease).finally(() => {
            resumePegolottiIncidentTasks(profileId, logs)
          }),
        (activity) => {
          const service = readConnectorLease(profileId)?.service
          publishPegolottiInvoiceAnalysisActivity(
            service
              ? readPegolottiInvoiceAnalysisUpdate(service, profileId, activity)
              : { profileId, activity }
          )
          publishPegolottiWebActivityChange(profileId)
        },
        (id) => preparePegolottiCommercialAccess(id, profileId)
      )
      if (state.store?.isPegolottiDesktopProfile()) {
        bindNativeSupplierSchedules(service, state.store)
      }
      const deployment = followSupplierConnectorDeployments(directory, connectors, service, (id) =>
        publishPegolottiSupplierChange(profileId, id)
      )
      const stopDraftUpdates = service.basketDraft.onChange(() =>
        publishPegolottiBasketDraftChange(profileId)
      )
      const stopDiscoveryUpdates = service.supplierDiscovery.onChanged(() =>
        publishPegolottiDiscoveryChange(profileId)
      )
      closeSessions = () => {
        releaseConnectorPortalsForProfile(profileId)
        stopDraftUpdates()
        stopDiscoveryUpdates()
        deployment.stop()
        connectors.close()
      }
      active = { profileId, service, closeSessions, deployment, updatingSchedules: new Set() }
    } catch (error) {
      closeSessions?.()
      logs.report({ code: 'startup-failed', operation: 'startup' })
      throw error
    }
  }
  if (start) {
    active.service.start()
    active.deployment.start()
    startPegolottiConnectorActivation(
      profileId,
      currentPegolottiLogs(),
      () => (active?.profileId === profileId ? active.deployment.refresh() : undefined),
      () => publishPegolottiLogs(profileId)
    )
  }
  return active.service
}

export async function preparePegolottiSupplierAutomations(store: Store): Promise<void> {
  if (store.isPegolottiDesktopProfile()) {
    const service = currentService(false)
    await pauseUnavailableSupplierSchedules(store, service)
    await initializeSupplierNativeSchedules(store, service)
  }
}

export const {
  dispatch: dispatchPegolottiSupplierCollection,
  recover: recoverPegolottiSupplierCollection
} = bindSupplierAutomationDispatch(
  () => state.store,
  () => currentService(false)
)

export function getPegolottiServiceForProfile(expectedProfileId: string): PegolottiService {
  if (state.activeOrcaProfile?.profile.id !== expectedProfileId) {
    throw new Error('Ce profil Pegolotti n’est pas actif.')
  }
  return currentService()
}

export function runPegolottiSupplierNow(profileId: string, supplierId: PegolottiLiveSupplierId) {
  const service = getPegolottiServiceForProfile(profileId)
  const { store, runtime } = state
  return runSupplierCollectionNow(supplierId, {
    store,
    service,
    runAutomationNow: runtime ? (id) => runtime.runAutomationNow(id) : undefined,
    isCurrentProfile: () =>
      active?.service === service &&
      state.activeOrcaProfile?.profile.id === profileId &&
      state.store === store &&
      state.runtime === runtime
  })
}

export function startPegolottiMonitoring(): void {
  try {
    const service = currentService()
    requestPegolottiProductReview()
    for (const id of service.liveSupplierIds()) {
      void service.restoreSupplierConnection(id).catch((error: unknown) => {
        console.warn('[pegolotti] Connexion fournisseur indisponible au démarrage.', error)
      })
    }
    const runtime = state.runtime
    const profileId = state.activeOrcaProfile?.profile.id
    if (runtime && profileId) {
      resumePegolottiDiscoveryWatch(profileId, service)
      resumePegolottiIncidentTasks(profileId, currentPegolottiLogs())
      resumePegolottiProductProposalCompletions(service)
      const readService = () => getPegolottiServiceForProfile(profileId)
      bindPegolottiMobileSuppliers(runtime, readService, profileId, () =>
        readPegolottiWebActivity(profileId, readService)
      )
      bindPegolottiMetroInvoiceBackfill(runtime, () => readService().metroInvoiceBackfill)
      startPegolottiWhatsApp(profileId)
    }
  } catch (error) {
    console.warn('[pegolotti] Fournisseurs indisponibles au démarrage.', error)
  }
}

function fromMainWindow(event: IpcMainInvokeEvent, start = true): PegolottiService {
  requirePegolottiMainWindow(event)
  return currentService(start)
}

function supplierId(value: unknown): PegolottiLiveSupplierId {
  if (isPegolottiLiveSupplierId(value)) {
    return value
  }
  throw new Error('Fournisseur inconnu.')
}

export function registerPegolottiIpc(): void {
  registerPegolottiSupplierCollectionIpc(
    (profileId) => (active?.profileId === profileId ? active.service : null),
    runPegolottiSupplierNow
  )
  registerPegolottiMissionsIpc()
  registerPegolottiInvoiceImportIpc(requirePegolottiMainWindow, getPegolottiServiceForProfile)
  registerPegolottiInvoiceChatAttachmentIpc()
  registerPegolottiInvoiceChatImportIpc(getPegolottiServiceForProfile)
  registerPegolottiInvoiceDelegationIpc((id) => (active?.profileId === id ? active.service : null))
  registerPegolottiInvoiceCadenceIpc(fromMainWindow)
  registerPegolottiCatalogueIpc(fromMainWindow)
  registerPegolottiRecipeArchiveIpc(fromMainWindow)
  registerPegolottiRestaurantMenuIpc(fromMainWindow)
  registerPegolottiWhatsAppIpc()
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
  app.on('will-quit', disposeActive)
}
