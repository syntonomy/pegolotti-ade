import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { z } from 'zod'
import { PEGOLOTTI_LOG_OPERATIONS, PEGOLOTTI_LOG_PERIOD_DAYS } from '../../shared/pegolotti-logs'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { readPegolottiConnectorRepairTask } from '../pegolotti/connector-onboarding'
import { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import {
  readPegolottiIncidentTask,
  readPegolottiIncidentWorker,
  readPegolottiMaintenanceWorker
} from '../pegolotti/incident-orchestration'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorStoreForProfile,
  readPegolottiConnectorActivation,
  readPegolottiConnectorCoordinators
} from './pegolotti-connector-activation'
import { publishPegolottiLogs, resumePegolottiIncidentTasks } from './pegolotti-incident-dispatch'
import { registerPegolottiMaintenanceIpc } from './pegolotti-maintenance-ipc'

const logFilters = z.object({
  id: z.uuid().optional(),
  supplierId: pegolottiLiveSupplierIdSchema.optional(),
  category: z.enum(['action', 'warning', 'incident']).optional(),
  operation: z.enum(PEGOLOTTI_LOG_OPERATIONS).optional(),
  periodDays: z.literal(PEGOLOTTI_LOG_PERIOD_DAYS).optional(),
  offset: z.number().int().min(0).max(40_000).optional(),
  includeMaintenanceMetrics: z.boolean().optional()
})

let active:
  | {
      profileId: string
      store: PegolottiLogStore
      observation?: { runtime: OrcaRuntimeService; unsubscribe: () => void }
    }
  | undefined

function observeMaintenanceTasks(runtime: OrcaRuntimeService, profileId: string): void {
  const current = active
  if (current?.profileId !== profileId || current.observation?.runtime === runtime) {
    return
  }
  current.observation?.unsubscribe()
  current.observation = undefined
  const db = runtime.getExistingOrchestrationDb()
  if (!db) {
    return
  }
  let queued = false
  const unsubscribe = db.crewChanges.subscribe((facets) => {
    if (queued || !facets.has('topology')) {
      return
    }
    queued = true
    queueMicrotask(() => {
      queued = false
      if (active === current && state.runtime === runtime) {
        publishPegolottiLogs(profileId)
      }
    })
  })
  current.observation = { runtime, unsubscribe }
}

export function currentPegolottiLogs(): PegolottiLogStore {
  const profileId = state.activeOrcaProfile?.profile.id
  if (!profileId) {
    throw new Error('Le profil local est en cours de démarrage.')
  }
  if (active?.profileId !== profileId) {
    active?.observation?.unsubscribe()
    const commit =
      typeof ORCA_BUILD_COMMIT === 'string' && /^[a-f0-9]{7,40}$/i.test(ORCA_BUILD_COMMIT)
        ? ORCA_BUILD_COMMIT.slice(0, 12)
        : null
    const build = [app.getVersion(), commit].filter(Boolean).join('+')
    const store = new PegolottiLogStore(
      join(getOrcaProfileDirectory(profileId), 'pegolotti-ade'),
      build,
      (log) => {
        publishPegolottiLogs(profileId)
        if (log.category === 'incident' && state.activeOrcaProfile?.profile.id === profileId) {
          resumePegolottiIncidentTasks(profileId, store)
        }
      }
    )
    active = { profileId, store }
  }
  return active.store
}

export function registerPegolottiLogsIpc(
  requireMainWindow: (event: IpcMainInvokeEvent) => void
): void {
  ipcMain.handle('pegolotti:logs', (event, input: unknown) => {
    requireMainWindow(event)
    const logs = currentPegolottiLogs()
    const filters = logFilters.parse(input)
    const page = logs.list(filters)
    const runtime = state.runtime
    const profileId = state.activeOrcaProfile?.profile.id
    if (runtime && profileId) {
      const { coordinator } = logs.maintenance()
      const connectorCoordinators = readPegolottiConnectorCoordinators(profileId, logs)
      const connectorStore = pegolottiConnectorStoreForProfile(profileId)
      if (connectorCoordinators.length) {
        try {
          observeMaintenanceTasks(runtime, profileId)
        } catch {
          // The journal remains readable when the native task store is recovering.
        }
      }
      for (const log of page.items) {
        if (log.category !== 'incident') {
          continue
        }
        try {
          const activeConnector = log.supplierId && connectorStore.activeDelivery(log.supplierId)
          const repair =
            activeConnector && activeConnector.manifest.version === 4
              ? connectorCoordinators
                  .map((owner) =>
                    readPegolottiConnectorRepairTask(
                      runtime,
                      owner,
                      log,
                      activeConnector.dispatchId
                    )
                  )
                  .find((task) => task !== null)
              : coordinator && readPegolottiConnectorRepairTask(runtime, coordinator, log)
          if (repair) {
            const task = readPegolottiMaintenanceWorker(runtime, repair) ?? repair
            const receipt = readPegolottiConnectorActivation(task.taskId)
            log.task = {
              ...task,
              role: 'connectors',
              status: receipt?.status === 'rejected' ? 'failed' : task.status
            }
          } else {
            const worker = readPegolottiIncidentWorker(runtime, log.id)
            const task = worker ?? readPegolottiIncidentTask(runtime, log.id)
            log.task = task && { ...task, role: 'developer' }
            if (
              worker?.status === 'completed' &&
              worker.workerState === 'succeeded' &&
              worker.runId === coordinator?.runId
            ) {
              const sourceReview = logs.maintenanceDelivery.readSourceReview({
                profileId,
                incidentId: log.id,
                taskId: worker.taskId,
                dispatchId: worker.dispatchId
              })
              if (sourceReview?.incidentBuild === log.build) {
                log.task = { ...worker, role: 'developer', sourceReview }
              }
            }
          }
          if (log.task?.dispatchId) {
            const dispatch = runtime
              .getExistingOrchestrationDb()
              ?.getDispatchContext(log.task.taskId)
            if (dispatch?.id === log.task.dispatchId && dispatch.run_id === log.task.runId) {
              log.task.attempt = {
                startedAt: dispatch.dispatched_at,
                completedAt: dispatch.completed_at,
                retry: Boolean(dispatch.retry_of_dispatch_id)
              }
            }
          }
        } catch {
          // The local journal remains readable during native task recovery.
        }
      }
    }
    if (
      filters.includeMaintenanceMetrics &&
      profileId &&
      state.store?.getSettings().pegolottiExpertMode === true
    ) {
      try {
        const db = runtime?.getExistingOrchestrationDb()
        page.maintenanceMetrics = logs.maintenanceMetrics(
          profileId,
          filters,
          db
            ? (id) => {
                const worker = readPegolottiIncidentWorker({ getOrchestrationDb: () => db }, id)
                const dispatch = worker && db.getDispatchContext(worker.taskId)
                return worker?.status === 'completed' &&
                  worker.workerState === 'succeeded' &&
                  dispatch?.id === worker.dispatchId &&
                  dispatch.run_id === worker.runId
                  ? {
                      startedAt: dispatch.dispatched_at,
                      completedAt: dispatch.completed_at,
                      retry: Boolean(dispatch.retry_of_dispatch_id)
                    }
                  : null
              }
            : null
        )
      } catch {
        // Les incidents restent consultables si leur synthèse ne peut pas être calculée.
      }
    }
    return page
  })
  registerPegolottiMaintenanceIpc(requireMainWindow, currentPegolottiLogs)
}
