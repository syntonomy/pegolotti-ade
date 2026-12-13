import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import type { TaskRow } from '../runtime/orchestration/db/orchestration-records'
import type { ConnectorWorkflowStore } from './connector-workflow-authoring'
import { isPegolottiConnectorRequestCancelled } from './connector-request-cancellation'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'

const activated = (record: ConnectorWorkflowRecord) =>
  record.steps.some(({ phase, state }) => phase === 'activer' && state === 'verified')

/** A closed dossier keeps no recovery once a newer dossier of its origin was activated; an open
 *  cart journal stays, since the supplier cart may still need restoring. */
export async function retireSupersededConnectorRecoveries(input: {
  readTask: (taskId: string) => Pick<TaskRow, 'status' | 'spec' | 'result'> | undefined
  store: ConnectorWorkflowStore
  origin: string
  assertCurrent: () => void
}): Promise<number> {
  const records = (await input.store.readOriginWorkflows?.(input.origin)) ?? []
  input.assertCurrent()
  const latestActivation = Math.max(
    ...records.filter(activated).map(({ updatedAt }) => updatedAt),
    Number.NEGATIVE_INFINITY
  )
  let retired = 0
  for (const record of records) {
    const task = input.readTask(record.taskId)
    const closed =
      task?.status === 'completed' ||
      task?.status === 'failed' ||
      (task?.status === 'blocked' && isPegolottiConnectorRequestCancelled(task))
    if (
      !record.recovery ||
      !closed ||
      record.updatedAt >= latestActivation ||
      (record.cartRecovery && record.cartRecovery.verifiedAt === undefined)
    ) {
      continue
    }
    const updated = structuredClone(record)
    // updatedAt is kept: it ranks which dossier a new request continues.
    delete updated.recovery
    const saved = await withPegolottiDatabaseAuthority(input.assertCurrent, () =>
      input.store.saveWorkflow(updated, record.revision)
    )
    input.assertCurrent()
    retired += saved ? 1 : 0
  }
  return retired
}
