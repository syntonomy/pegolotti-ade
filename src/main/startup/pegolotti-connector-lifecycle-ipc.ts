import { ipcMain } from 'electron'
import { z } from 'zod'
import { pegolottiConnectorContentVersionSchema } from '../../shared/pegolotti-connector-lifecycle'
import {
  isPegolottiConnectorId,
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import {
  pegolottiConnectorIdSchema,
  pegolottiLiveSupplierIdSchema
} from '../../shared/pegolotti-supplier-id-schema'
import {
  archiveActiveConnector,
  readConnectorLifecycle,
  restoreActiveConnector
} from '../pegolotti/connector-lifecycle'
import type { followSupplierConnectorDeployments } from '../pegolotti/supplier-connector-deployments'
import type { PegolottiService } from '../pegolotti'
import type { Store } from '../persistence/loading-store/store'
import {
  pauseConnectorSchedules,
  resumeConnectorSchedules
} from '../pegolotti/connector-native-schedules'
import { provisionLinkedSupplierSchedules } from '../pegolotti/supplier-native-schedules'
import { mainProcessState as state } from './main-process-state'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'
import { verifySupplierConnectorLiveRead } from '../pegolotti/supplier-connectors'

const scope = z.strictObject({
  profileId: z.string().min(1).max(128),
  supplierId: pegolottiLiveSupplierIdSchema
})
const versionRequest = scope.extend({
  dispatchId: z.string().min(1).max(200),
  commit: pegolottiConnectorContentVersionSchema,
  revision: z.number().int().nonnegative()
})
const archiveRequest = versionRequest.extend({ supplierId: pegolottiConnectorIdSchema })
const restoreRequest = versionRequest.extend({ previousDispatchId: z.string().min(1).max(200) })

type ReadConnectorLease = (profileId: string) =>
  | {
      deployment: ReturnType<typeof followSupplierConnectorDeployments>
      updatingSchedules: Set<PegolottiLiveSupplierId>
      service: PegolottiService
    }
  | undefined

export async function pauseUnavailableSupplierSchedules(
  store: Store,
  service: PegolottiService
): Promise<void> {
  const active = new Set(service.liveSupplierIds())
  const unavailable = store
    .listAutomations()
    .flatMap(({ enabled, action }) =>
      enabled && action?.kind === 'supplier-collection' && !active.has(action.supplierId)
        ? [action.supplierId]
        : []
    )
  if (unavailable.length > 0 && pauseConnectorSchedules(store, unavailable)) {
    await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
  }
}

export async function provisionConnectedSupplier(
  profileId: string,
  supplierId: PegolottiSupplierId,
  readLease: ReadConnectorLease
): Promise<void> {
  const lease = readLease(profileId)
  const store = state.store
  if (
    !store ||
    !lease ||
    !isPegolottiLiveSupplierId(supplierId) ||
    lease.updatingSchedules.has(supplierId)
  ) {
    return
  }
  const { service, updatingSchedules } = lease
  const current = () =>
    state.store === store &&
    readLease(profileId) === lease &&
    service.liveSupplierIds().includes(supplierId)
  updatingSchedules.add(supplierId)
  try {
    const resumed = isPegolottiConnectorId(supplierId)
      ? await resumeConnectorSchedules(
          store,
          service,
          supplierId,
          pegolottiConnectorStoreForProfile(profileId),
          current
        )
      : false
    const provisioned = await provisionLinkedSupplierSchedules(store, service, supplierId, current)
    if (current() && (resumed || provisioned)) {
      state.runtime?.notifyAutomationsChanged({ reason: 'definition' })
    }
  } finally {
    updatingSchedules.delete(supplierId)
  }
}

export function registerPegolottiConnectorLifecycleIpc(readLease: ReadConnectorLease): void {
  ipcMain.handle('pegolotti:connectorLifecycle', (event, input: unknown) => {
    requirePegolottiMainWindow(event)
    const target = scope.parse(input)
    if (requirePegolottiActiveProfile() !== target.profileId) {
      return null
    }
    return readConnectorLifecycle(pegolottiConnectorStoreForProfile(target.profileId), target)
  })
  ipcMain.handle('pegolotti:archiveConnector', (event, input: unknown) => {
    requirePegolottiMainWindow(event)
    const request = archiveRequest.parse(input)
    const profileId = requirePegolottiActiveProfile()
    const { store, runtime } = state
    const lease = readLease(profileId)
    if (request.profileId !== profileId || !store?.isPegolottiDesktopProfile() || !lease) {
      return 'changed' as const
    }
    return archiveActiveConnector(
      pegolottiConnectorStoreForProfile(profileId),
      store,
      lease.deployment,
      request,
      () => lease.updatingSchedules.has(request.supplierId),
      () => runtime?.notifyAutomationsChanged({ reason: 'definition' })
    )
  })
  ipcMain.handle('pegolotti:restoreConnector', (event, input: unknown) => {
    requirePegolottiMainWindow(event)
    const request = restoreRequest.parse(input)
    const profileId = requirePegolottiActiveProfile()
    const { store } = state
    const lease = readLease(profileId)
    if (request.profileId !== profileId || !store?.isPegolottiDesktopProfile() || !lease) {
      return 'changed' as const
    }
    return restoreActiveConnector(
      pegolottiConnectorStoreForProfile(profileId),
      store,
      lease.deployment,
      request,
      () =>
        state.store === store &&
        state.activeOrcaProfile?.profile.id === profileId &&
        readLease(profileId) === lease,
      () => lease.updatingSchedules.has(request.supplierId),
      async (_taskId, manifest, isCurrent) => {
        const proof = await verifySupplierConnectorLiveRead(profileId, manifest, isCurrent)
        return isCurrent() ? proof : undefined
      }
    )
  })
}
