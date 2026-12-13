import { recoverConnectorCartBaseline } from './connector-cart-workflow-recovery'
import type { ConnectorWorkflowStore } from './connector-workflow-authoring'

const firstRetryMs = 60_000
const longestRetryMs = 6 * 60 * 60_000

/**
 * Lets the app itself take back the single line an interrupted cart probe left with a supplier,
 * whichever agent or AI provider owns the dossier. It never adds a line and never orders.
 */
export function createConnectorProbeLineRemoval(ports: {
  profileId: string
  store: Pick<
    ConnectorWorkflowStore,
    'readWorkflow' | 'saveWorkflow' | 'readOpenCartRecoveryWorkflows'
  >
  current: () => boolean
  publish: () => void
  now?: () => number
  /** Dossiers last written before this time belong to a process whose probes have ended. */
  processStartedAt?: number
}) {
  const startedAt = ports.processStartedAt ?? Math.floor(performance.timeOrigin)
  const retries = new Map<string, { failures: number; nextAt: number }>()
  return async function removeInterruptedProbeLines(): Promise<void> {
    const records = (await ports.store.readOpenCartRecoveryWorkflows?.()) ?? []
    const open = new Set(records.flatMap((record) => record.cartRecovery?.id ?? []))
    for (const id of retries.keys()) {
      if (!open.has(id)) {
        retries.delete(id)
      }
    }
    for (const record of records) {
      const journal = record.cartRecovery
      const now = ports.now?.() ?? Date.now()
      if (!ports.current()) {
        return
      }
      if (
        !journal ||
        journal.manualReviewRequired ||
        (retries.get(journal.id)?.nextAt ?? 0) > now
      ) {
        continue
      }
      const restored = await recoverConnectorCartBaseline(
        ports.profileId,
        {
          store: ports.store,
          taskId: record.taskId,
          origin: record.origin,
          owner: record.owner,
          current: ports.current
        },
        { removeOnly: true, interruptedBefore: startedAt }
      ).catch(() => false)
      if (restored) {
        retries.delete(journal.id)
        ports.publish()
        continue
      }
      const failures = (retries.get(journal.id)?.failures ?? 0) + 1
      retries.set(journal.id, {
        failures,
        nextAt: now + Math.min(longestRetryMs, firstRetryMs * 2 ** (failures - 1))
      })
    }
  }
}
