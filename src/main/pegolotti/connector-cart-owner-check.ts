import { connectorCartRecoveryStatus } from '../../shared/pegolotti-connector-cart-recovery'
import {
  connectorWorkflowAwaitsOwnerCartCheck,
  connectorWorkflowRecordSchema,
  type ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import type { ConnectorWorkflowStore } from './connector-workflow-authoring'
import { refreshConnectorWorkflowPlan } from './connector-workflow-plan'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'

/** Lifts the restoration lock once the supplier cart is known to match its pre-probe state. */
export function releaseConnectorCartRestorationLock(
  record: ConnectorWorkflowRecord,
  now: number
): void {
  record.cartProbeStarted = false
  delete record.portal
  for (const step of [...record.steps, ...record.roles.flatMap((role) => role.steps)]) {
    if (step.diagnosticCode === 'cart-restoration-unverified') {
      Object.assign(step, { state: 'ready', blockedBy: [] })
      delete step.diagnosticCode
      delete step.proofKind
    }
  }
  if (record.recovery?.code === 'cart-restoration-unverified') {
    record.recovery.state = 'scheduled'
    record.recovery.nextAt = now
    delete record.recovery.code
  }
}

/** Records the owner's statement that the supplier cart holds nothing left by Pegolotti. */
export async function confirmConnectorCartCheckedByOwner(input: {
  store: ConnectorWorkflowStore
  taskId: string
  origin: string
  current: () => boolean
  now?: () => number
}): Promise<boolean> {
  const guard = () => {
    if (!input.current()) {
      throw new Error('connector-workflow-changed')
    }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    guard()
    const record = await input.store.readWorkflow(input.taskId, input.origin)
    guard()
    if (
      !record ||
      !connectorWorkflowAwaitsOwnerCartCheck({
        ...record,
        ...connectorCartRecoveryStatus(record.cartRecovery)
      })
    ) {
      return false
    }
    const now = input.now?.() ?? Date.now()
    const updated = structuredClone(record)
    const journal = updated.cartRecovery
    if (journal && journal.verifiedAt === undefined) {
      journal.verifiedAt = now
      delete journal.pending
      delete journal.manualReviewRequired
    }
    releaseConnectorCartRestorationLock(updated, now)
    updated.cartOwnerCheckedAt = now
    refreshConnectorWorkflowPlan(updated)
    updated.updatedAt = now
    connectorWorkflowRecordSchema.parse(updated)
    const saved = await withPegolottiDatabaseAuthority(guard, () =>
      input.store.saveWorkflow(updated, record.revision)
    )
    guard()
    if (saved) {
      return true
    }
  }
  throw new Error('connector-workflow-revision-conflict')
}
