import { z } from 'zod'
import type { DispatchContextRow } from '../runtime/orchestration/db/orchestration-records'
import { abandonWorkerDispatchWithEffects } from '../runtime/rpc/methods/orchestration/worker/worker-dispatch-abandonment'
import type { ConnectorWorkflowRecoveryPorts } from './connector-workflow-recovery-contract'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'

const resolvedKind = 'pegolotti-connector-repair-resolved'
const resolution = z.object({ kind: z.literal(resolvedKind), resolvedAt: z.number() })

/** When a repair was closed because what it was opened for no longer held, else null. */
export function readConnectorRepairResolution(
  result: string | null | undefined
): { resolvedAt: number } | null {
  if (!result?.includes(resolvedKind)) {
    return null
  }
  try {
    return resolution.safeParse(JSON.parse(result)).data ?? null
  } catch {
    return null
  }
}

/**
 * Ends a repair with nothing left to repair, including one whose agent finished without
 * delivering: no more recovery attempts and no failed badge.
 */
export async function closeResolvedConnectorRepair(input: {
  ports: Pick<ConnectorWorkflowRecoveryPorts, 'runtime' | 'repairResolved' | 'publish' | 'store'>
  taskId: string
  origin: string
  dispatch: Pick<DispatchContextRow, 'id' | 'status'>
  assertCurrent: () => void
  now: number
}): Promise<'resolved' | 'busy' | undefined> {
  const { ports, dispatch, assertCurrent } = input
  const context = { taskId: input.taskId, origin: input.origin, store: ports.store }
  const db = ports.runtime.getOrchestrationDb()
  if (
    readConnectorRepairResolution(db.getTask(context.taskId)?.result) ||
    !(await ports.repairResolved?.(context.taskId, assertCurrent))
  ) {
    return undefined
  }
  assertCurrent()
  if (dispatch.status === 'pending' || dispatch.status === 'dispatched') {
    const abandoned = abandonWorkerDispatchWithEffects(
      ports.runtime,
      dispatch.id,
      'Pegolotti: nothing left to repair'
    )
    if (abandoned.disposition !== 'abandoned' && abandoned.disposition !== 'context_only') {
      return 'busy'
    }
  }
  const record = await context.store.readWorkflow(context.taskId, context.origin)
  assertCurrent()
  if (record?.recovery) {
    const updated = structuredClone(record)
    // updatedAt is kept: it ranks which dossier a new request continues.
    delete updated.recovery
    const saved = await withPegolottiDatabaseAuthority(assertCurrent, () =>
      context.store.saveWorkflow(updated, record.revision)
    )
    assertCurrent()
    if (!saved) {
      return 'busy'
    }
  }
  db.updateTaskStatus(
    context.taskId,
    'completed',
    JSON.stringify({
      kind: resolvedKind,
      previousResult: db.getTask(context.taskId)?.result ?? null,
      resolvedAt: input.now
    })
  )
  ports.publish()
  return 'resolved'
}
