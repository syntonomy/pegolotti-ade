import {
  PEGOLOTTI_CONNECTOR_ADAPTER_RECIPE,
  PEGOLOTTI_CONNECTOR_CHECKOUT_RECIPE,
  type PegolottiConnectorRequestResult
} from '../../shared/pegolotti-connector-checklist'
import type { PegolottiLog } from '../../shared/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import {
  connectorMarkerPrefix,
  connectorPortalPrefix,
  nextConnectorRequestTask,
  type ConnectorRequestRevisions
} from './connector-request-selection'
export { canResumePegolottiConnectorRequest } from './connector-request-selection'
import { connectorDiscoveryInstructions, startConnectorTask } from './connector-onboarding-worker'
import { validatePegolottiConnectorRequest } from './connector-request-input'
import {
  connectorDocumentDiagnosisTaskId,
  connectorRepairOperationPrefix,
  connectorRepairPrefix,
  connectorRepairReviewMatches,
  connectorRepairSpecificationDetails,
  canRepairConnectorDelivery,
  repairableConnectorIncident
} from './connector-repair-task'
import { connectorRepairRecurred, latestConnectorRepairTask } from './connector-repair-episode'
import {
  connectorDiagnosisConcluded,
  connectorSupplierRepairs,
  openConnectorSupplierRepair
} from './connector-supplier-repairs'
import {
  connectorNamePrefix,
  connectorNextVersionLine,
  connectorRevisionPrefix,
  connectorTaskIdPattern,
  readPegolottiConnectorTaskRequest
} from './connector-task-request'
export {
  readPegolottiConnectorTask,
  readPegolottiConnectorTaskRequest
} from './connector-task-request'
import {
  queuePegolottiMaintenanceTask,
  type PegolottiIncidentTaskReference,
  type PegolottiMaintenanceCoordinator
} from './incident-orchestration'

export function pegolottiConnectorManifestPath(taskId: string): string {
  if (!connectorTaskIdPattern.test(taskId)) {
    throw new Error('La tâche de création du connecteur est invalide.')
  }
  return `connectors/${taskId}.json`
}

export async function requestPegolottiConnector(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  input: unknown,
  build: string,
  isCurrent: () => boolean,
  store?: ConnectorRequestRevisions,
  assertCurrent?: () => void,
  options?: { waitForPortal: boolean }
): Promise<PegolottiConnectorRequestResult> {
  const { name, origin, portal, nextVersion } = validatePegolottiConnectorRequest(input)
  const marker = `${connectorMarkerPrefix}${origin}`
  const { id, revision } = await nextConnectorRequestTask(
    runtime,
    origin,
    coordinator.runId,
    portal,
    store,
    nextVersion
  )
  const task = await queuePegolottiMaintenanceTask(
    runtime,
    coordinator,
    {
      id,
      marker,
      title: `Connecteur ${name}`,
      spec: [
        marker,
        `${connectorNamePrefix}${name}`,
        revision > 0 ? `${connectorRevisionPrefix}${revision}` : '',
        `${connectorPortalPrefix}${portal}`,
        ...(nextVersion ? [connectorNextVersionLine] : []),
        coordinator.connectorMode === 'native'
          ? 'Livre l’adaptateur JSON avec livrer_manifeste_connecteur après avoir consulté consulter_contrat_connecteur.'
          : `Livre l’adaptateur dans ${pegolottiConnectorManifestPath(id)} et committe-le localement.`,
        '',
        ...(options?.waitForPortal
          ? [connectorDiscoveryInstructions(coordinator.connectorMode === 'native'), '']
          : []),
        PEGOLOTTI_CONNECTOR_ADAPTER_RECIPE,
        '',
        PEGOLOTTI_CONNECTOR_CHECKOUT_RECIPE,
        'Cette tâche précise le champ checkout à livrer si le schéma local du dépôt a été généré avant cette capacité.'
      ].join('\n')
    },
    assertCurrent
  )
  return options?.waitForPortal
    ? { task, agent: 'waiting' }
    : await startConnectorTask(runtime, coordinator, task, build, isCurrent)
}

export function readPegolottiConnectorRepairTask(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  coordinator: PegolottiMaintenanceCoordinator,
  log: PegolottiLog,
  diagnosisDispatchId?: string
): PegolottiIncidentTaskReference | null {
  if (!repairableConnectorIncident(log)) {
    return null
  }
  const taskId = diagnosisDispatchId
    ? connectorDocumentDiagnosisTaskId(
        coordinator.runId,
        log.supplierId,
        diagnosisDispatchId,
        log.operation
      )
    : latestConnectorRepairTask(runtime.getOrchestrationDb(), coordinator.runId, log).id
  const request = readPegolottiConnectorTaskRequest(runtime, taskId)
  return request?.repair &&
    (diagnosisDispatchId
      ? request.repair.diagnosis && request.repair.replacesDispatchId === diagnosisDispatchId
      : request.repair.incidentId === log.id &&
        request.repair.reviewId === log.connectorReview?.id) &&
    request.repair.supplierId === log.supplierId &&
    request.repair.operation === log.operation
    ? { taskId, runId: request.runId, status: request.status }
    : null
}

export async function requestPegolottiConnectorRepair(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  log: PegolottiLog,
  isCurrent: () => boolean,
  store: Pick<PegolottiConnectorActivationStore, 'activeDelivery' | 'revision'>,
  options?: { userRequested: boolean }
): Promise<PegolottiConnectorRequestResult | null> {
  if (!repairableConnectorIncident(log) || !isCurrent()) {
    return null
  }
  const revision = store.revision()
  const active = await store.activeDelivery(log.supplierId)
  if (
    !active ||
    !connectorRepairReviewMatches(log.connectorReview, active, runtime) ||
    store.revision() !== revision ||
    !isCurrent() ||
    !canRepairConnectorDelivery(active, log, coordinator.connectorMode === 'native')
  ) {
    return null
  }
  const diagnosisDispatchId =
    active.manifest.version === 4 && !log.connectorReview ? active.dispatchId : undefined
  const db = runtime.getOrchestrationDb()
  const previous = readPegolottiConnectorRepairTask(runtime, coordinator, log, diagnosisDispatchId)
  const latest = latestConnectorRepairTask(db, coordinator.runId, log)
  const recurred =
    !diagnosisDispatchId &&
    !!previous &&
    connectorRepairRecurred(
      db.getTask(previous.taskId),
      readPegolottiConnectorTaskRequest(runtime, previous.taskId)?.repair,
      active,
      log.lastAt
    )
  if (previous && !recurred) {
    return startConnectorTask(runtime, coordinator, previous, log.build, isCurrent)
  }
  const repairs = connectorSupplierRepairs(runtime, log.supplierId)
  const open = openConnectorSupplierRepair(
    repairs,
    coordinator.runId,
    active.dispatchId,
    log.operation
  )
  if (open) {
    // Another run's repair is already being worked on by its agent; this incident only joins it.
    return open.runId === coordinator.runId
      ? startConnectorTask(runtime, coordinator, open, log.build, isCurrent)
      : { task: open, agent: 'waiting' }
  }
  // Only automatic sweeps trust an earlier conclusion; a user asking again gets a new diagnosis.
  if (diagnosisDispatchId && !options?.userRequested && connectorDiagnosisConcluded(repairs, log)) {
    return null
  }
  const { name, origin } = active.manifest
  const marker = `${connectorMarkerPrefix}${origin}`
  const id = diagnosisDispatchId
    ? connectorDocumentDiagnosisTaskId(
        coordinator.runId,
        log.supplierId,
        diagnosisDispatchId,
        log.operation
      )
    : recurred
      ? latest.next
      : latest.id
  if (!id) {
    return null
  }
  const task = await queuePegolottiMaintenanceTask(
    runtime,
    coordinator,
    {
      id,
      marker,
      title: diagnosisDispatchId
        ? `Diagnostiquer les documents de ${name}`
        : `Réparer le connecteur ${name}`,
      spec: [
        marker,
        `${connectorNamePrefix}${name}`,
        `${connectorRepairPrefix}${log.supplierId} ${log.id} ${active.dispatchId}${log.connectorReview ? ` ${log.connectorReview.id}` : ''}`,
        `${connectorRepairOperationPrefix}${log.operation}`,
        ...connectorRepairSpecificationDetails(
          log,
          active.manifest,
          pegolottiConnectorManifestPath(id),
          coordinator.connectorMode === 'native'
        )
      ].join('\n')
    },
    () => {
      if (!isCurrent() || store.revision() !== revision) {
        throw new Error('Le connecteur actif a changé pendant la demande.')
      }
    }
  )
  return startConnectorTask(runtime, coordinator, task, log.build, isCurrent)
}
