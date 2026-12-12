import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import { createHash } from 'node:crypto'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'
import { isPegolottiConnectorRequestCancelled } from './connector-request-cancellation'
import { easyCmdActivationKey } from './connector-easycmd-activation'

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

export type ConnectorRequestRevisions = AwaitableDatabaseMethods<
  Pick<PegolottiConnectorActivationStore, 'read' | 'revisionForOrigin' | 'activeDelivery'>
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

async function resumableConnectorRequestTaskId(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  candidates: readonly string[],
  store?: ConnectorRequestRevisions,
  requestedPortal?: string,
  nextVersion = false
): Promise<string | undefined> {
  const db = runtime.getOrchestrationDb()
  for (const id of candidates) {
    const task = db.getTask(id)
    if (task && isPegolottiConnectorRequestCancelled(task)) {
      continue
    }
    const dispatch = task && db.getDispatchContext(id)
    const dispatchedReceipt = dispatch && (await store?.read(dispatch.id))
    const bundledId = easyCmdActivationKey(id)
    const bundledReceipt = task && !dispatchedReceipt ? await store?.read(bundledId) : undefined
    const receipt =
      dispatchedReceipt ??
      (bundledReceipt?.status === 'activated' && bundledReceipt.portalProof?.protocol === 'easycmd'
        ? bundledReceipt
        : undefined)
    const receiptOwner = dispatchedReceipt ? dispatch?.id : bundledId
    // Only an explicit next-version request leaves the active delivery's task behind.
    if (
      task?.status === 'completed' &&
      receipt?.status === 'activated' &&
      (nextVersion ||
        (await store?.activeDelivery(receipt.supplierId))?.dispatchId !== receiptOwner)
    ) {
      continue
    }
    if (task && requestedPortal && (task.status === 'ready' || task.status === 'failed')) {
      const line = task.spec.split('\n').find((value) => value.startsWith(connectorPortalPrefix))
      const savedPortal =
        line?.slice(connectorPortalPrefix.length) ?? new URL('/', requestedPortal).href
      if (savedPortal !== requestedPortal) {
        continue
      }
    }
    if (
      task &&
      (task.status !== 'failed' ||
        (dispatch?.status === 'failed' && db.getWorkerDispatch(dispatch.id)?.state === 'failed')) &&
      (!dispatch || receipt?.status !== 'rejected')
    ) {
      return id
    }
  }
  return undefined
}

export async function nextConnectorRequestTask(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  origin: string,
  runId: string,
  portal: string,
  store?: ConnectorRequestRevisions,
  nextVersion = false
): Promise<{ id: string; revision: number }> {
  const db = runtime.getOrchestrationDb()
  for (let revision = (await store?.revisionForOrigin(origin)) ?? 0; ; revision++) {
    const candidates = connectorRequestTaskCandidates(origin, runId, revision)
    const previous = await resumableConnectorRequestTaskId(
      runtime,
      candidates,
      store,
      portal,
      nextVersion
    )
    if (previous) {
      return { id: previous, revision }
    }
    if (!candidates.some((id) => db.getTask(id))) {
      return { id: candidates[0], revision }
    }
  }
}

export async function canResumePegolottiConnectorRequest(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  coordinator: PegolottiMaintenanceCoordinator,
  origin: string,
  store: ConnectorRequestRevisions
): Promise<boolean> {
  const candidates = connectorRequestTaskCandidates(
    origin,
    coordinator.runId,
    await store.revisionForOrigin(origin)
  )
  return !!(await resumableConnectorRequestTaskId(runtime, candidates, store))
}
