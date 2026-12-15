import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  checkoutConnectorProtocol,
  connectorMarkerPrefix,
  connectorPortalPrefix,
  connectorProtocols,
  connectorTaskId,
  previewConnectorProtocol
} from './connector-request-selection'
import {
  readConnectorCommercialSelection,
  readConnectorIdentityOrigins,
  readConnectorLinkedOrigins
} from './connector-commercial-selection'
import { connectorRequestInput, parsePegolottiConnectorPortal } from './connector-request-input'
import { connectorRepairPrefix, readConnectorRepairHeader } from './connector-repair-task'
import type { PegolottiIncidentTaskReference } from './incident-orchestration'

export const connectorNamePrefix = 'Fournisseur demandé '
export const connectorRevisionPrefix = 'Révision du connecteur '
export const connectorNextVersionLine =
  'Version suivante du connecteur actif à la demande du restaurateur'
export const connectorTaskIdPattern = /^task_[a-f0-9]{12}$/

export function readPegolottiConnectorTask(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  taskId: string
): PegolottiIncidentTaskReference | null {
  const request = readConnectorTask(runtime, taskId)
  return request && { runId: request.runId, taskId, status: request.status }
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
        ...(request.repair && { repair: request.repair }),
        ...(request.linkedOrigins?.length && { linkedOrigins: request.linkedOrigins }),
        ...(request.identityOrigins?.length && { identityOrigins: request.identityOrigins }),
        ...(request.nextVersion && { nextVersion: true })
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
    repair: undefined,
    linkedOrigins: readConnectorLinkedOrigins(task.spec),
    identityOrigins: readConnectorIdentityOrigins(task.spec, commercial?.origin ?? origin),
    nextVersion: task.spec.split('\n').includes(connectorNextVersionLine)
  }
}
