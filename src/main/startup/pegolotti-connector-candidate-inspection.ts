import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { PegolottiCandidateValidation } from '../pegolotti/maintenance-candidate-validation'
import { readPegolottiConnectorTask } from '../pegolotti/connector-onboarding'
import { mainProcessState as state } from './main-process-state'
import {
  readPegolottiConnectorActivation,
  readPegolottiConnectorCoordinators
} from './pegolotti-connector-activation'

export async function inspectPegolottiConnectorCandidateInProfile(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  taskId: string,
  validator: PegolottiCandidateValidation,
  isOriginCurrent: () => boolean = () => true
) {
  const profile = state.activeOrcaProfile
  const isCurrent = () =>
    state.activeOrcaProfile === profile &&
    state.runtime === runtime &&
    state.activeOrcaProfile?.profile.id === profileId &&
    isOriginCurrent()
  if (!isCurrent()) {
    return { status: 'blocked', reason: 'source-changed' } as const
  }
  const task = readPegolottiConnectorTask(runtime, taskId)
  const coordinator =
    task &&
    (await readPegolottiConnectorCoordinators(profileId, logs)).find(
      (entry) => entry.runId === task.runId
    )
  if (!coordinator) {
    return { status: 'blocked', reason: 'unverified-attempt' } as const
  }
  const receipt = await readPegolottiConnectorActivation(taskId)
  if (receipt) {
    return receipt
  }
  const result = await validator.inspectConnector(runtime, coordinator, taskId)
  return isCurrent() &&
    (await readPegolottiConnectorCoordinators(profileId, logs)).some(
      (entry) =>
        entry.runId === coordinator.runId &&
        entry.sessionId === coordinator.sessionId &&
        entry.workspaceId === coordinator.workspaceId
    )
    ? result
    : ({ status: 'blocked', reason: 'source-changed' } as const)
}
