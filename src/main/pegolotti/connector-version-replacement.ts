import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import type { PegolottiConnectorRejection } from '../../shared/pegolotti-maintenance-validation'
import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import { connectorManifestId, isSupplierDocumentOperation } from './connector-activation-record'
import type { SupplierDocumentOperation } from './supplier-adapter'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'

type ActivationDb = { getTask(id: string): { created_at: string } | undefined }
type ActiveDeliveries = AwaitableDatabaseMethods<
  Pick<PegolottiConnectorActivationStore, 'activeDelivery'>
>

/**
 * An owner-requested next version replaces its portal's active delivery, which keeps its
 * collections running. A request older than the active delivery never overrides it.
 */
export async function connectorVersionReplacement(
  db: ActivationDb,
  store: ActiveDeliveries,
  taskId: string,
  manifest: ConnectorDeliveryManifest
): Promise<string | undefined> {
  const active = await store.activeDelivery(connectorManifestId(manifest))
  if (!active) {
    return undefined
  }
  const requestedAt = Date.parse(exposeUtcTimestamp(db.getTask(taskId)?.created_at ?? null) ?? '')
  const activatedAt = active.activatedAt ? Date.parse(active.activatedAt) : 0
  return Number.isFinite(requestedAt) && Number.isFinite(activatedAt) && requestedAt >= activatedAt
    ? active.dispatchId
    : undefined
}

/** The delivery a validated candidate takes over from: its repair target or, for an explicit next version, the active one. */
export async function connectorCandidateReplacement(
  db: ActivationDb,
  store: ActiveDeliveries,
  request: {
    taskId: string
    repair?: { replacesDispatchId: string; operation: string }
    nextVersion?: boolean
  },
  result: ConnectorDeliveryManifest | PegolottiConnectorRejection
): Promise<{ replacesDispatchId?: string; documentRecovery?: SupplierDocumentOperation }> {
  const { repair } = request
  if (repair) {
    const operation = repair.operation
    return {
      replacesDispatchId: repair.replacesDispatchId,
      ...(isSupplierDocumentOperation(operation) && { documentRecovery: operation })
    }
  }
  const replaced =
    typeof result === 'string' || !request.nextVersion
      ? undefined
      : await connectorVersionReplacement(db, store, request.taskId, result)
  return replaced ? { replacesDispatchId: replaced } : {}
}
