import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiLog } from '../../shared/pegolotti-logs'
import type { TaskRow } from '../runtime/orchestration/db/orchestration-records'
import type { ActiveConnectorDelivery } from './connector-activation-record'
import {
  connectorRepairEpisodes,
  connectorRepairTaskId,
  type ConnectorRepair
} from './connector-repair-task'

/** The incident's latest repair task and the id its next episode would take. */
export function latestConnectorRepairTask(
  db: { getTask(id: string): unknown },
  runId: string,
  log: Pick<PegolottiLog, 'id' | 'connectorReview'> & { supplierId: PegolottiLiveSupplierId }
): { id: string; next?: string } {
  const episode = (index: number) =>
    connectorRepairTaskId(runId, log.supplierId, log.id, log.connectorReview?.id, index)
  let id = episode(0)
  for (let index = 1; index < connectorRepairEpisodes; index++) {
    const next = episode(index)
    if (!db.getTask(next)) {
      return { id, next }
    }
    id = next
  }
  return { id }
}

/** A finished repair whose replacement breaks the same way again calls for a new episode. */
export function connectorRepairRecurred(
  task: Pick<TaskRow, 'status'> | undefined,
  repair: Pick<ConnectorRepair, 'replacesDispatchId'> | undefined,
  active: Pick<ActiveConnectorDelivery, 'dispatchId' | 'activatedAt'> | null | undefined,
  lastAt: string
): boolean {
  // Failures the old delivery logs before its replacement goes live must not count against it.
  return Boolean(
    task?.status === 'completed' &&
    repair &&
    active?.activatedAt &&
    active.dispatchId !== repair.replacesDispatchId &&
    Date.parse(lastAt) > Date.parse(active.activatedAt)
  )
}
