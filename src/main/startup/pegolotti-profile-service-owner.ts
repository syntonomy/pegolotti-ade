import { withoutPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import { disposePegolottiPosSandboxClients } from '../pegolotti/database-worker/pos-sandbox-client'
import { join } from 'node:path'
import type { PegolottiLiveSupplierId, PegolottiSupplierId } from '../../shared/pegolotti'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { PegolottiService } from '../pegolotti'
import { releaseConnectorPortalsForProfile } from '../pegolotti/connector-portal-onboarding'
import { followSupplierConnectorDeployments } from '../pegolotti/supplier-connector-deployments'
import { openPegolottiSupplierConnectors } from '../pegolotti/supplier-connectors'
import { bindNativeSupplierSchedules } from '../pegolotti/supplier-automation'
import { mainProcessState as state } from './main-process-state'
import { journalPegolottiToolFailures } from '../bots/pegolotti-tool-failure'
import { publishPegolottiDiscoveryChange } from './pegolotti-discovery-change'
import { resumePegolottiDiscoveryWatch } from './pegolotti-discovery-watch'
import {
  publishPegolottiInvoiceAnalysisActivity,
  readPegolottiInvoiceAnalysisUpdate
} from './pegolotti-invoice-analysis-activity'
import { resumePegolottiProductProposalCompletions } from './pegolotti-restaurant-store-ipc'
import { publishPegolottiBasketDraftChange } from './pegolotti-basket-ipc'
import { currentPegolottiLogs, disposePegolottiProfileLogs } from './pegolotti-profile-logs'
import { preparePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { closePegolottiRestaurantMenuSource } from './pegolotti-restaurant-menu-ipc'
import { startPegolottiWhatsApp, stopPegolottiWhatsApp } from './pegolotti-whatsapp-ipc'
import { publishPegolottiLogs, resumePegolottiIncidentTasks } from './pegolotti-incident-dispatch'
import { stopPegolottiConnectorActivation } from './pegolotti-connector-activation'
import { startPegolottiConnectorSupervision } from './pegolotti-connector-supervision'
import { stopPegolottiProductReview } from './pegolotti-product-review'
import { requirePegolottiActiveProfile } from './pegolotti-main-window'
import {
  startPegolottiInvoiceInbox,
  stopPegolottiInvoiceInbox
} from './pegolotti-invoice-inbox-watch'
import { bindPegolottiMobileSuppliers } from '../runtime/rpc/methods/pegolotti-mobile'
import { readPegolottiWebActivity } from './pegolotti-web-activity'
import {
  publishPegolottiSupplierChange,
  resumePegolottiSupplierFollowUps
} from './pegolotti-supplier-change'
import { publishPegolottiWebActivityChange } from './pegolotti-web-activity-change'
import { bindPegolottiMetroInvoiceBackfill } from '../runtime/rpc/methods/pegolotti-metro-invoice-backfill'
import { provisionConnectedSupplier } from './pegolotti-connector-lifecycle-ipc'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { hasActiveConnectorPortalForProfile } from '../pegolotti/connector-portal-registry'
import { pegolottiLiveConnectorHooks } from './pegolotti-supplier-automatic-sign-in'
import { followPegolottiSupplierReconnection } from './pegolotti-supplier-run-resumption'
import {
  disposePegolottiBrowserExtension,
  getActiveSupplierBrowserBridge
} from './pegolotti-browser-extension-service'

let active:
  | {
      profileId: string
      profile: NonNullable<typeof state.activeOrcaProfile>
      service: PegolottiService
      deployment: ReturnType<typeof followSupplierConnectorDeployments>
      portalOrigin: (id: PegolottiLiveSupplierId) => string | null
      updatingSchedules: Set<PegolottiLiveSupplierId>
      closeSessions: () => void
      startup?: Promise<void>
    }
  | undefined

export function disposePegolottiProfileService(): void {
  serviceGeneration++
  disposePegolottiPosSandboxClients()
  closePegolottiRestaurantMenuSource()
  stopPegolottiConnectorActivation()
  stopPegolottiProductReview()
  stopPegolottiWhatsApp()
  stopPegolottiInvoiceInbox()
  active?.service.stop()
  active?.closeSessions()
  disposePegolottiBrowserExtension()
  active = undefined
  disposePegolottiProfileLogs()
}

export const readConnectorLease = (profileId: string) =>
  active?.profileId === profileId && active.profile === state.activeOrcaProfile ? active : undefined

let serviceGeneration = 0
let preparing:
  | {
      profile: NonNullable<typeof state.activeOrcaProfile>
      profileId: string
      promise: Promise<void>
    }
  | undefined

async function createProfileService(profileId: string, generation: number): Promise<void> {
  const profile = state.activeOrcaProfile
  if (!profile || profile.profile.id !== profileId) {
    throw new Error('Le profil Pegolotti a changé avant son ouverture.')
  }
  const logs = currentPegolottiLogs()
  let closeSessions: (() => void) | undefined
  let candidate: PegolottiService | undefined
  try {
    const directory = join(getOrcaProfileDirectory(profileId), 'pegolotti-ade')
    const browserBridge = await getActiveSupplierBrowserBridge()
    const connectors = await openPegolottiSupplierConnectors(
      profileId,
      directory,
      async (supplierId, account, order) => {
        const lease = readConnectorLease(profileId)
        if (!lease || lease.profile !== profile || lease.service !== candidate) {
          throw new Error('Le profil Pegolotti a changé pendant l’annulation du brouillon.')
        }
        await lease.service.forgetCancelledPortalOrder(supplierId, account, order)
      },
      pegolottiLiveConnectorHooks(profileId, profile, logs.report)
    )
    closeSessions = connectors.close
    const followReconnection = followPegolottiSupplierReconnection(
      profileId,
      () => candidate?.supplierReconnection,
      connectors.portalOrigin
    )
    const publishSupplierChange = (id: PegolottiSupplierId) => {
      publishPegolottiSupplierChange(profileId, id)
      followReconnection(id)
    }
    const service = new PegolottiService(
      directory,
      connectors.adapters,
      (id) => withoutPegolottiDatabaseAuthority(() => publishSupplierChange(id)),
      logs.report,
      (id) =>
        withoutPegolottiDatabaseAuthority(() =>
          provisionConnectedSupplier(profileId, id, readConnectorLease).finally(() => {
            resumePegolottiIncidentTasks(profileId, logs)
          })
        ),
      (activity) => {
        const service = readConnectorLease(profileId)?.service
        void (
          service
            ? readPegolottiInvoiceAnalysisUpdate(service, profileId, activity)
            : Promise.resolve({ profileId, activity })
        )
          .then((update) => {
            if (state.activeOrcaProfile === profile) {
              publishPegolottiInvoiceAnalysisActivity(update)
              publishPegolottiWebActivityChange(profileId)
            }
          })
          .catch((error: unknown) => console.warn('[pegolotti] Analyse indisponible.', error))
      },
      (id) => preparePegolottiCommercialAccess(id, profileId),
      () => {
        if (generation !== serviceGeneration || state.activeOrcaProfile !== profile) {
          throw new Error('Le profil Pegolotti a changé pendant l’accès aux données.')
        }
      }
    )
    candidate = service
    journalPegolottiToolFailures(service, logs.report)
    browserBridge.setChangeGuard(
      () => !service.hasMaintenanceConflict() && !hasActiveConnectorPortalForProfile(profileId),
      () => service.invalidateSupplierBrowser()
    )
    await service.ready
    if (generation !== serviceGeneration || state.activeOrcaProfile !== profile) {
      service.stop()
      throw new Error('Le profil Pegolotti a changé pendant le démarrage.')
    }
    const store = state.store
    if (store?.isPegolottiDesktopProfile()) {
      await bindNativeSupplierSchedules(service, store)
    }
    if (
      generation !== serviceGeneration ||
      state.activeOrcaProfile !== profile ||
      state.store !== store
    ) {
      throw new Error('Le profil Pegolotti a changé pendant la préparation du suivi.')
    }
    const deployment = followSupplierConnectorDeployments(
      directory,
      connectors,
      service,
      publishSupplierChange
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
    active = {
      profileId,
      profile,
      service,
      closeSessions,
      deployment,
      portalOrigin: connectors.portalOrigin,
      updatingSchedules: new Set()
    }
  } catch (error) {
    candidate?.stop()
    closeSessions?.()
    logs.report({ code: 'startup-failed', operation: 'startup' })
    throw error
  }
}

export function readReadyPegolottiProfileService(): PegolottiService {
  const profileId = requirePegolottiActiveProfile()
  if (active?.profileId !== profileId || active.profile !== state.activeOrcaProfile) {
    throw new Error('Le service Pegolotti est en cours de démarrage.')
  }
  return active.service
}

async function startProfileService(): Promise<void> {
  const current = active
  if (!current) {
    throw new Error('Le service Pegolotti est en cours de démarrage.')
  }
  current.startup ??= (async () => {
    await current.service.start()
    await current.deployment.start()
    if (active !== current || state.activeOrcaProfile !== current.profile) {
      return
    }
    startPegolottiConnectorSupervision(
      current.profileId,
      currentPegolottiLogs(),
      () => {
        if (active === current) {
          void current.deployment
            .refresh()
            .catch((error: unknown) =>
              console.warn('[pegolotti] Connecteurs indisponibles.', error)
            )
        }
      },
      () => publishPegolottiLogs(current.profileId)
    )
    startPegolottiInvoiceInbox(current, () => readConnectorLease(current.profileId) === current)
  })().catch((error: unknown) => {
    current.startup = undefined
    throw error
  })
  return current.startup
}

export async function preparePegolottiProfileService(start = true): Promise<PegolottiService> {
  const profileId = requirePegolottiActiveProfile()
  const profile = state.activeOrcaProfile!
  if (active?.profileId !== profileId || active.profile !== profile) {
    if (preparing?.profileId !== profileId || preparing.profile !== profile) {
      disposePegolottiProfileService()
      const promise = withoutPegolottiDatabaseAuthority(() =>
        createProfileService(profileId, serviceGeneration)
      ).finally(() => {
        if (preparing?.promise === promise) {
          preparing = undefined
        }
      })
      preparing = { profileId, profile, promise }
    }
    await preparing.promise
  }
  if (start) {
    await withoutPegolottiDatabaseAuthority(() => startProfileService())
  }
  return readReadyPegolottiProfileService()
}

export async function startPegolottiMonitoring(): Promise<void> {
  try {
    const service = await preparePegolottiProfileService()
    await service.ready
    if (service !== (await preparePegolottiProfileService())) {
      return
    }
    resumePegolottiSupplierFollowUps(service.liveSupplierIds())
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
