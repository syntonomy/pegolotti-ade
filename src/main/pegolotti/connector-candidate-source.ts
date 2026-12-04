import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readPegolottiConnectorCandidateBlob } from './connector-candidate-artifact'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'
import type { PegolottiCandidateValidation } from './maintenance-candidate-validation'

export async function readConnectorCandidateSource({
  runtime,
  store,
  coordinator,
  taskId,
  dispatchId,
  validator,
  isCurrent
}: {
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb' | 'showManagedWorktree'>
  store: Partial<Pick<PegolottiConnectorActivationStore, 'nativeCandidate'>>
  coordinator: PegolottiMaintenanceCoordinator
  taskId: string
  dispatchId: string
  validator: PegolottiCandidateValidation
  isCurrent: () => boolean
}): Promise<{ blob: string | null; contentVersion: string } | null> {
  if (coordinator.connectorMode === 'native') {
    const dispatch = runtime.getOrchestrationDb().getDispatchContextById(dispatchId)
    const candidate = await store.nativeCandidate?.(dispatchId)
    if (
      !isCurrent() ||
      !candidate ||
      candidate.taskId !== taskId ||
      candidate.sessionId !== dispatch?.assignee_orca_session_id ||
      dispatch.creator_orca_session_id !== coordinator.sessionId ||
      dispatch.run_id !== coordinator.runId ||
      dispatch.status !== 'completed'
    ) {
      return null
    }
    return { blob: candidate.blob, contentVersion: `sha256:${candidate.sha256}` }
  }
  const candidate = await validator.inspectConnector(runtime, coordinator, taskId)
  if (candidate.status !== 'checks-required' || !isCurrent()) {
    return null
  }
  const blob = await readPegolottiConnectorCandidateBlob(runtime, coordinator, taskId, candidate)
  return isCurrent() ? { blob, contentVersion: candidate.commit } : null
}
