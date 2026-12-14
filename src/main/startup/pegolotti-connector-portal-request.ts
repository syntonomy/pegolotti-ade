import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import { isPegolottiConnectorRequestCancelled } from '../pegolotti/connector-request-cancellation'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { readPegolottiCoordinatorSnapshot } from './pegolotti-connector-coordinator-snapshot'

export async function connectorPortalRequest(
  runtime: OrcaRuntimeService,
  profileId: string,
  getLogs: () => PegolottiLogStore,
  taskId: string
) {
  const request = readPegolottiConnectorTaskRequest(runtime, taskId)
  if (!request || request.repair) {
    return undefined
  }
  const snapshot = await readPegolottiCoordinatorSnapshot(runtime, profileId, getLogs(), {
    origin: request.origin,
    taskId
  })
  const coordinator = snapshot?.coordinators.find((entry) => entry.runId === request.runId)
  if (!coordinator || !snapshot) {
    return undefined
  }
  const profile = state.activeOrcaProfile
  // The request itself, not one coordinator snapshot: the owner's sign-in outlives unrelated writes.
  const isLive = () => {
    const task = runtime.getOrchestrationDb().getTask(taskId, request.runId)
    return (
      state.runtime === runtime &&
      state.activeOrcaProfile === profile &&
      Boolean(task && !isPegolottiConnectorRequestCancelled(task))
    )
  }
  const isCurrent = () => snapshot.isCurrent() && isLive()
  if (!isCurrent()) {
    return undefined
  }
  return { request, coordinator, isCurrent, isLive }
}
