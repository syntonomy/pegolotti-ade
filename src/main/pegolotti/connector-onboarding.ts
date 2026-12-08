import {
  PEGOLOTTI_CONNECTOR_ADAPTER_RECIPE,
  PEGOLOTTI_CONNECTOR_CHECKOUT_RECIPE,
  type PegolottiConnectorRequestResult
} from '../../shared/pegolotti-connector-checklist'
import type { PegolottiLog } from '../../shared/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { isGeneratedId } from '../runtime/orchestration/db/generated-id'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import {
  checkoutConnectorProtocol,
  connectorMarkerPrefix,
  connectorPortalPrefix,
  connectorProtocols,
  connectorTaskId,
  nextConnectorRequestTask,
  previewConnectorProtocol,
  type ConnectorRequestRevisions
} from './connector-request-selection'
export { canResumePegolottiConnectorRequest } from './connector-request-selection'
import { connectorDiscoveryInstructions, startConnectorTask } from './connector-onboarding-worker'
import { readConnectorCommercialSelection } from './connector-commercial-selection'
import {
  connectorRequestInput,
  parsePegolottiConnectorPortal,
  validatePegolottiConnectorRequest
} from './connector-request-input'
import {
  connectorDocumentDiagnosisTaskId,
  connectorRepairOperationPrefix,
  connectorRepairPrefix,
  connectorRepairReviewMatches,
  connectorRepairSpecificationDetails,
  connectorRepairTaskId,
  isConnectorDocumentDiagnosis,
  readConnectorRepairHeader,
  repairableConnectorIncident
} from './connector-repair-task'
import {
  queuePegolottiMaintenanceTask,
  type PegolottiIncidentTaskReference,
  type PegolottiMaintenanceCoordinator
} from './incident-orchestration'

const connectorNamePrefix = 'Fournisseur demandé '
const connectorRevisionPrefix = 'Révision du connecteur '
const connectorTaskIdPattern = /^task_[a-f0-9]{12}$/

export function readPegolottiConnectorTask(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  taskId: string
): PegolottiIncidentTaskReference | null {
  const request = readConnectorTask(runtime, taskId)
  return request && { runId: request.runId, taskId, status: request.status }
}

export function pegolottiConnectorManifestPath(taskId: string): string {
  if (!connectorTaskIdPattern.test(taskId)) {
    throw new Error('La tâche de création du connecteur est invalide.')
  }
  return `connectors/${taskId}.json`
}

export function readPegolottiConnectorTaskRequest(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  taskId: string
) {
  const request = readConnectorTask(runtime, taskId)
  if (!request?.title?.startsWith(connectorNamePrefix) || !request.protocol) {
    return null
  }
  const details = connectorRequestInput.safeParse({
    name: request.title.slice(connectorNamePrefix.length),
    portal: request.portal
  })
  return details.success
    ? {
        runId: request.runId,
        taskId,
        status: request.status,
        origin: request.origin,
        seedOrigin: request.seedOrigin ?? request.origin,
        portal: request.portal,
        name: details.data.name,
        requiresPortalPreview:
          request.protocol === previewConnectorProtocol ||
          request.protocol === checkoutConnectorProtocol,
        ...(request.protocol === checkoutConnectorProtocol && { requiresCheckout: true }),
        ...(request.repair && { repair: request.repair })
      }
    : null
}

function readConnectorTask(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  taskId: string
) {
  if (!connectorTaskIdPattern.test(taskId)) {
    return null
  }
  const task = runtime.getOrchestrationDb().getTask(taskId)
  const [marker, title, revisionLine, operation] = task?.spec.split('\n', 4) ?? []
  if (!task || !marker?.startsWith(connectorMarkerPrefix)) {
    return null
  }
  const { run_id: runId, status, spec } = task
  const origin = marker.slice(connectorMarkerPrefix.length)
  const originUrl = parsePegolottiConnectorPortal(origin)
  if (originUrl?.origin !== origin) {
    return null
  }
  if (revisionLine?.startsWith(connectorRepairPrefix)) {
    const repair = readConnectorRepairHeader(revisionLine, operation, origin, runId, taskId, spec)
    if (!repair) {
      return null
    }
    return {
      runId,
      status,
      origin,
      portal: originUrl.href,
      title,
      protocol: previewConnectorProtocol,
      repair
    }
  }
  const revision = revisionLine?.startsWith(connectorRevisionPrefix)
    ? Number(revisionLine.slice(connectorRevisionPrefix.length))
    : 0
  if (!Number.isSafeInteger(revision) || revision < 0) {
    return null
  }
  const protocol = connectorProtocols.find(
    (entry) => connectorTaskId(marker, runId, entry, revision) === taskId
  )
  if (
    !protocol &&
    connectorTaskId(marker, runId) !== taskId &&
    connectorTaskId(marker) !== taskId
  ) {
    return null
  }
  const requestedPortal = operation?.startsWith(connectorPortalPrefix)
    ? parsePegolottiConnectorPortal(operation.slice(connectorPortalPrefix.length))
    : null
  const portal = requestedPortal?.origin === origin ? requestedPortal.href : originUrl.href
  const commercial = readConnectorCommercialSelection(task.spec, origin)
  return {
    runId,
    status,
    origin: commercial?.origin ?? origin,
    portal: commercial?.portal ?? portal,
    seedOrigin: origin,
    title,
    protocol,
    repair: undefined
  }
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
  const { name, origin, portal } = validatePegolottiConnectorRequest(input)
  const marker = `${connectorMarkerPrefix}${origin}`
  const { id, revision } = await nextConnectorRequestTask(
    runtime,
    origin,
    coordinator.runId,
    portal,
    store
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
    : connectorRepairTaskId(coordinator.runId, log.supplierId, log.id, log.connectorReview?.id)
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
  store: Pick<PegolottiConnectorActivationStore, 'activeDelivery' | 'revision'>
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
    (active.manifest.version === 4
      ? !isConnectorDocumentDiagnosis(active.dispatchId, log.operation)
      : !isGeneratedId(active.dispatchId, 'ctx'))
  ) {
    return null
  }
  const diagnosisDispatchId = active.manifest.version === 4 ? active.dispatchId : undefined
  const previous = readPegolottiConnectorRepairTask(runtime, coordinator, log, diagnosisDispatchId)
  if (previous) {
    return startConnectorTask(runtime, coordinator, previous, log.build, isCurrent)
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
    : connectorRepairTaskId(coordinator.runId, log.supplierId, log.id, log.connectorReview?.id)
  const task = await queuePegolottiMaintenanceTask(
    runtime,
    coordinator,
    {
      id,
      marker,
      title:
        active.manifest.version === 4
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
