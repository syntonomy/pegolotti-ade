import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import {
  PEGOLOTTI_LOG_OPERATIONS,
  PEGOLOTTI_LOG_PERIOD_DAYS,
  PEGOLOTTI_LOG_RESOLUTIONS
} from '../../shared/pegolotti-logs'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { readPegolottiConnectorRepairTask } from '../pegolotti/connector-onboarding'
import { repairableConnectorIncident } from '../pegolotti/connector-repair-task'
import { isPegolottiConnectorRequestCancelled } from '../pegolotti/connector-request-cancellation'
import {
  readPegolottiIncidentTask,
  readPegolottiIncidentWorker,
  readPegolottiMaintenanceWorker
} from '../pegolotti/incident-orchestration'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorStoreForProfile,
  readPegolottiConnectorActivation,
  readPegolottiConnectorCoordinators
} from './pegolotti-connector-activation'
import { registerPegolottiMaintenanceIpc } from './pegolotti-maintenance-ipc'
import { currentPegolottiLogs, observeMaintenanceTasks } from './pegolotti-profile-logs'

export { currentPegolottiLogs } from './pegolotti-profile-logs'

const logFilters = z.object({
  id: z.uuid().optional(),
  supplierId: pegolottiLiveSupplierIdSchema.optional(),
  category: z.enum(['action', 'warning', 'incident', 'activity']).optional(),
  operation: z.enum(PEGOLOTTI_LOG_OPERATIONS).optional(),
  periodDays: z.literal(PEGOLOTTI_LOG_PERIOD_DAYS).optional(),
  resolution: z.enum(PEGOLOTTI_LOG_RESOLUTIONS).optional(),
  offset: z.number().int().min(0).max(40_000).optional(),
  includeMaintenanceMetrics: z.boolean().optional()
})

export function registerPegolottiLogsIpc(
  requireMainWindow: (event: IpcMainInvokeEvent) => void
): void {
  ipcMain.handle('pegolotti:logs', async (event, input: unknown) => {
    requireMainWindow(event)
    const profile = state.activeOrcaProfile
    const runtime = state.runtime
    const profileId = profile?.profile.id
    const logs = currentPegolottiLogs()
    const filters = logFilters.parse(input)
    const page = await logs.list(filters)
    if (runtime && profileId) {
      const { coordinator } = await logs.maintenance()
      const connectorCoordinators = await readPegolottiConnectorCoordinators(profileId, logs)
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
          const activeConnector =
            log.supplierId && (await connectorStore.activeDelivery(log.supplierId))
          if (activeConnector && repairableConnectorIncident(log)) {
            log.connectorRepairAvailable = true
          }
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
              : connectorCoordinators
                  .map((owner) => readPegolottiConnectorRepairTask(runtime, owner, log))
                  .find((task) => task !== null)
          if (repair) {
            const task = readPegolottiMaintenanceWorker(runtime, repair) ?? repair
            const receipt = await readPegolottiConnectorActivation(task.taskId)
            const cancelled =
              task.status === 'blocked' &&
              isPegolottiConnectorRequestCancelled(
                runtime.getOrchestrationDb().getTask(task.taskId)
              )
            log.task = {
              ...task,
              role: 'connectors',
              status: receipt?.status === 'rejected' ? 'failed' : task.status,
              ...(cancelled && { cancelled: true as const })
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
              const sourceReview = await logs.maintenanceDelivery.readSourceReview({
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
        page.maintenanceMetrics = await logs.maintenanceMetrics(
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
    requireMainWindow(event)
    if (state.activeOrcaProfile !== profile || state.runtime !== runtime) {
      throw new Error('Le profil du journal Pegolotti a changé pendant la lecture.')
    }
    return page
  })
  registerPegolottiMaintenanceIpc(requireMainWindow, currentPegolottiLogs)
}
