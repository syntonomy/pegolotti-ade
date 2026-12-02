import type { PegolottiLog, PegolottiMaintenanceCoordinator } from '../../shared/pegolotti-logs'
import type {
  PegolottiCandidatePreflight,
  PegolottiDesktopSourceReview
} from '../../shared/pegolotti-maintenance-validation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readPegolottiIncidentWorker } from './incident-orchestration'
import type { PegolottiCandidateValidation } from './maintenance-candidate-validation'
import type { MaintenanceDeliveryJournal } from './maintenance-delivery-journal'

export async function inspectPegolottiMaintenanceIncident({
  runtime,
  coordinator,
  profileId,
  incident,
  validator,
  journal,
  isCurrent
}: {
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb' | 'showManagedWorktree'>
  coordinator: PegolottiMaintenanceCoordinator
  profileId: string
  incident: Pick<PegolottiLog, 'id' | 'build'>
  validator: PegolottiCandidateValidation
  journal: MaintenanceDeliveryJournal
  isCurrent: () => boolean
}): Promise<PegolottiCandidatePreflight | PegolottiDesktopSourceReview> {
  const worker = readPegolottiIncidentWorker(runtime, incident.id)
  if (!worker) {
    return { status: 'waiting', reason: 'worker-pending' }
  }
  const result = await validator.inspect(runtime, coordinator, incident.id, worker.dispatchId)
  if (!isCurrent()) {
    return { status: 'blocked', reason: 'source-changed' }
  }
  if (result.status !== 'checks-required') {
    return result
  }
  const current = readPegolottiIncidentWorker(runtime, incident.id)
  if (
    current?.status !== 'completed' ||
    current.workerState !== 'succeeded' ||
    current.runId !== coordinator.runId ||
    current.taskId !== worker.taskId ||
    current.dispatchId !== worker.dispatchId
  ) {
    return { status: 'blocked', reason: 'source-changed' }
  }
  return journal.recordSourceReview({
    scope: {
      profileId,
      incidentId: incident.id,
      taskId: worker.taskId,
      dispatchId: worker.dispatchId
    },
    incidentBuild: incident.build,
    source: result
  })
}
