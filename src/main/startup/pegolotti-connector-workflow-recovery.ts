import { app } from 'electron'
import { readPegolottiConnectorSharingRequirement } from '../pegolotti/connector-ai-sharing'
import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import { readConnectorPortalStatus } from '../pegolotti/connector-portal-onboarding'
import {
  followConnectorWorkflowRecovery,
  latestConnectorWorkflowRequests
} from '../pegolotti/connector-workflow-recovery'
import { recoverConnectorWorkflowTask } from '../pegolotti/connector-workflow-recovery-task'
import { observeConnectorRecoveryWorker } from '../pegolotti/connector-workflow-recovery-worker'
import type { PegolottiMaintenanceCoordinator } from '../pegolotti/maintenance-coordinator'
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
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import type { ConnectorWorkflowRecoveryOutcome } from '../pegolotti/connector-workflow-recovery-contract'
import { reviewCurrentConnectorPostImport } from './pegolotti-connector-post-import-review'

function recoveryPorts(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  current: () => boolean
): Parameters<typeof followConnectorWorkflowRecovery>[0] {
  const store = pegolottiConnectorStoreForProfile(profileId)
  const profileStore = state.store
  return {
    runtime,
    profileId,
    store,
    current: () => current() && state.store === profileStore,
    coordinators: () => readPegolottiConnectorCoordinators(profileId, logs),
    readReceipt: (dispatchId) => store.read(dispatchId),
    afterActivatedImport: (supplierId) => reviewCurrentConnectorPostImport(profileId, supplierId),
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
      if (request?.repair) {
        const repair = request.repair
        const revision = store.revision()
        const active = await store.activeDelivery(repair.supplierId)
        assertCurrent()
        if (
          repair.diagnosis ||
          store.revision() !== revision ||
          active?.dispatchId !== repair.replacesDispatchId ||
          active.manifest.origin !== request.origin
        ) {
          return { state: 'unknown', code: 'replacement-stale' }
        }
        try {
          await getPegolottiServiceForProfile(profileId).verifyConnectorPortalAccount(
            repair.supplierId
          )
          assertCurrent()
          return store.revision() === revision
            ? { state: 'ready', authenticated: true }
            : { state: 'unknown', code: 'replacement-stale' }
        } catch {
          assertCurrent()
          return { state: 'waiting-user', code: 'portal-user-action-required' }
        }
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
  }
}

export function startConnectorWorkflowRecovery(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  current: () => boolean
) {
  return followConnectorWorkflowRecovery(recoveryPorts(runtime, profileId, logs, current))
}

export async function resumeConnectorWorkflowRecoveryForUser(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  coordinator: PegolottiMaintenanceCoordinator,
  taskId: string,
  assertCurrent: () => void
) {
  return resumeConnectorWorkflowRecovery(
    runtime,
    profileId,
    logs,
    coordinator,
    taskId,
    assertCurrent,
    true
  )
}

export async function resumeConnectorWorkflowRecovery(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  coordinator: PegolottiMaintenanceCoordinator,
  taskId: string,
  assertCurrent: () => void,
  manual = false
): Promise<ConnectorWorkflowRecoveryOutcome> {
  const request = readPegolottiConnectorTaskRequest(runtime, taskId)
  if (!request || request.runId !== coordinator.runId || coordinator.connectorMode !== 'native') {
    return 'unavailable'
  }
  const coordinators = await readPegolottiConnectorCoordinators(profileId, logs)
  const current = () => {
    assertCurrent()
    return (
      latestConnectorWorkflowRequests(runtime, coordinators).get(request.origin)?.task.id === taskId
    )
  }
  return recoverConnectorWorkflowTask({
    ...recoveryPorts(runtime, profileId, logs, current),
    coordinator,
    taskId,
    origin: request.origin,
    ...(manual && { manual: true as const }),
    observe: (dispatch, guard) =>
      observeConnectorRecoveryWorker({
        runtime,
        coordinator,
        dispatch,
        origin: request.origin,
        assertCurrent: guard
      })
  })
}
