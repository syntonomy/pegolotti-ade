import { createHash } from 'node:crypto'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiConnectorActivationStore } from './connector-activation-store'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'

export const connectorMarkerPrefix = 'Connecteur Pegolotti ADE '
export const connectorPortalPrefix = 'Adresse de départ du portail '
export const previewConnectorProtocol = 'portal-adapter-v2'
export const checkoutConnectorProtocol = 'portal-adapter-v3'
const legacyConnectorProtocols = ['manifest-v1', 'portal-adapter-v1'] as const
export const connectorProtocols = [
  checkoutConnectorProtocol,
  previewConnectorProtocol,
  ...legacyConnectorProtocols
] as const
type ConnectorProtocol = (typeof connectorProtocols)[number]

export function connectorTaskId(
  marker: string,
  runId?: string,
  protocol?: ConnectorProtocol,
  revision = 0
): string {
  const parts = [runId, marker]
  if (protocol) {
    parts.push(protocol)
    if (revision > 0) {
      parts.push(String(revision))
    }
  }
  const key = runId === undefined ? marker : JSON.stringify(parts)
  return `task_${createHash('sha256').update(key).digest('hex').slice(0, 12)}`
}

export type ConnectorRequestRevisions = Pick<
  PegolottiConnectorActivationStore,
  'read' | 'revisionForOrigin'
>

function connectorRequestTaskCandidates(
  origin: string,
  runId: string,
  revision: number
): [string, ...string[]] {
  const marker = `${connectorMarkerPrefix}${origin}`
  return [
    connectorTaskId(marker, runId, checkoutConnectorProtocol, revision),
    ...([previewConnectorProtocol, ...legacyConnectorProtocols] as const).map((protocol) =>
      connectorTaskId(marker, runId, protocol, revision)
    )
  ]
}

function resumableConnectorRequestTaskId(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  candidates: readonly string[],
  store?: ConnectorRequestRevisions,
  requestedPortal?: string
): string | undefined {
  const db = runtime.getOrchestrationDb()
  return candidates.find((id) => {
    const task = db.getTask(id)
    const dispatch = task && db.getDispatchContext(id)
    if (task && requestedPortal && (task.status === 'ready' || task.status === 'failed')) {
      const line = task.spec.split('\n').find((value) => value.startsWith(connectorPortalPrefix))
      const savedPortal =
        line?.slice(connectorPortalPrefix.length) ?? new URL('/', requestedPortal).href
      if (savedPortal !== requestedPortal) {
        return false
      }
    }
    return (
      task &&
      (task.status !== 'failed' ||
        (dispatch?.status === 'failed' && db.getWorkerDispatch(dispatch.id)?.state === 'failed')) &&
      (!dispatch || store?.read(dispatch.id)?.status !== 'rejected')
    )
  })
}

export function nextConnectorRequestTask(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  origin: string,
  runId: string,
  portal: string,
  store?: ConnectorRequestRevisions
): { id: string; revision: number } {
  const db = runtime.getOrchestrationDb()
  for (let revision = store?.revisionForOrigin(origin) ?? 0; ; revision++) {
    const candidates = connectorRequestTaskCandidates(origin, runId, revision)
    const previous = resumableConnectorRequestTaskId(runtime, candidates, store, portal)
    if (previous) {
      return { id: previous, revision }
    }
    if (!candidates.some((id) => db.getTask(id))) {
      return { id: candidates[0], revision }
    }
  }
}

export function canResumePegolottiConnectorRequest(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  coordinator: PegolottiMaintenanceCoordinator,
  origin: string,
  store: ConnectorRequestRevisions
): boolean {
  const candidates = connectorRequestTaskCandidates(
    origin,
    coordinator.runId,
    store.revisionForOrigin(origin)
  )
  return !!resumableConnectorRequestTaskId(runtime, candidates, store)
}
