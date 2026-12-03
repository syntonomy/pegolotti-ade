import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  PEGOLOTTI_ORCHESTRATED_WORK_CHANNEL,
  type PegolottiOrchestratedWork,
  type PegolottiOrchestratedWorkUpdate
} from '../../shared/pegolotti-orchestrated-work'
import {
  projectPegolottiOrchestratedWork,
  samePegolottiCoordinator
} from '../pegolotti/orchestrated-work'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { readSessionWorkers } from '../runtime/rpc/methods/orchestration/worker/session-workers-method'
import { mainProcessState as state } from './main-process-state'
import { readPegolottiConnectorCoordinators } from './pegolotti-connector-activation'
import { requirePegolottiActiveProfile } from './pegolotti-main-window'

export function registerPegolottiOrchestratedWorkIpc(
  requireMainWindow: (event: IpcMainInvokeEvent) => void,
  getLogs: () => PegolottiLogStore
): void {
  ipcMain.handle(
    PEGOLOTTI_ORCHESTRATED_WORK_CHANNEL,
    async (event): Promise<PegolottiOrchestratedWorkUpdate> => {
      requireMainWindow(event)
      const profileId = requirePegolottiActiveProfile()
      const profile = state.activeOrcaProfile
      const runtime = state.runtime
      if (!runtime) {
        return { profileId, activity: null }
      }
      const logs = getLogs()
      const coordinators = await readPegolottiConnectorCoordinators(profileId, logs)
      const coordinatorSessionIds = [...new Set(coordinators.map(({ sessionId }) => sessionId))]
      const sessions = await Promise.all(
        coordinatorSessionIds.map(
          async (sessionId) => [sessionId, await readSessionWorkers(runtime, sessionId)] as const
        )
      )
      if (state.runtime !== runtime || state.activeOrcaProfile !== profile) {
        return { profileId, activity: null }
      }
      const current = await readPegolottiConnectorCoordinators(profileId, logs)
      const maintenance = (await logs.maintenance()).coordinator
      const workers = new Map(sessions)
      const work = new Map<string, PegolottiOrchestratedWork>()
      for (const coordinator of current) {
        if (!coordinators.some((entry) => samePegolottiCoordinator(entry, coordinator))) {
          continue
        }
        for (const worker of workers.get(coordinator.sessionId) ?? []) {
          const entry = await projectPegolottiOrchestratedWork(
            {
              profileId,
              runtime,
              coordinator,
              logs,
              canReadMaintenance: samePegolottiCoordinator(coordinator, maintenance)
            },
            worker
          )
          if (entry) {
            work.set(entry.dispatchId, entry)
          }
        }
      }
      requireMainWindow(event)
      if (state.runtime !== runtime || state.activeOrcaProfile !== profile) {
        return { profileId, activity: null }
      }
      return {
        profileId,
        activity: {
          coordinatorSessionIds: [...new Set(current.map(({ sessionId }) => sessionId))],
          work: [...work.values()]
        }
      }
    }
  )
}
