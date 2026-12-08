import { app } from 'electron'
import { readPegolottiConnectorSharingRequirement } from '../pegolotti/connector-ai-sharing'
import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import { readConnectorPortalStatus } from '../pegolotti/connector-portal-onboarding'
import { followConnectorWorkflowRecovery } from '../pegolotti/connector-workflow-recovery'
import { startPegolottiMaintenanceWorker } from '../pegolotti/incident-orchestration'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorDirectoryForProfile,
  pegolottiConnectorStoreForProfile,
  readPegolottiConnectorCoordinators
} from './pegolotti-connector-activation'
import { openPegolottiConnectorPortal } from './pegolotti-connector-request-ipc'
import { publishPegolottiLogs } from './pegolotti-incident-dispatch'

export function startConnectorWorkflowRecovery(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  current: () => boolean
) {
  const store = pegolottiConnectorStoreForProfile(profileId)
  const profileStore = state.store
  return followConnectorWorkflowRecovery({
    runtime,
    profileId,
    store,
    current: () => current() && state.store === profileStore,
    coordinators: () => readPegolottiConnectorCoordinators(profileId, logs),
    readReceipt: (dispatchId) => store.read(dispatchId),
    async prepare(taskId, assertCurrent) {
      assertCurrent()
      const request = readPegolottiConnectorTaskRequest(runtime, taskId)
      const coordinators = await readPegolottiConnectorCoordinators(profileId, logs)
      assertCurrent()
      const coordinator = coordinators.find((entry) => entry.runId === request?.runId)
      if (!profileStore || !coordinator) {
        return { state: 'unknown', code: 'connector-owner-unverified' }
      }
      const sharing = await readPegolottiConnectorSharingRequirement(
        runtime,
        profileId,
        pegolottiConnectorDirectoryForProfile(profileId),
        () => profileStore.getSettings(),
        assertCurrent,
        coordinator
      )
      if (sharing) {
        return { state: 'waiting-user', code: 'ai-configuration-required' }
      }
      await openPegolottiConnectorPortal(runtime, profileId, () => logs, taskId, true)
      assertCurrent()
      const portal = readConnectorPortalStatus(profileId, taskId)
      if (portal === 'awaiting-login' || portal === 'opening') {
        return { state: 'waiting-user', code: 'portal-user-action-required' }
      }
      return {
        state: 'ready',
        authenticated: portal === 'connected' || portal === 'resume-failed'
      }
    },
    async start(coordinator, task, previousDispatchId, assertCurrent) {
      await startPegolottiMaintenanceWorker(
        runtime,
        coordinator,
        task,
        app.getVersion(),
        assertCurrent,
        previousDispatchId
      )
    },
    publish: () => publishPegolottiLogs(profileId)
  })
}
