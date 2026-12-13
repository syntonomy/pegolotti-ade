import { connectorCartRecoveryStatus } from '../../shared/pegolotti-connector-cart-recovery'
import {
  connectorWorkflowAwaitsOwnerCartCheck,
  connectorWorkflowHasCartRestorationLock,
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
    const updated = settleOwnerCartCheck(record, now)
    const saved = await withPegolottiDatabaseAuthority(guard, () =>
      input.store.saveWorkflow(updated, record.revision)
    )
    guard()
    if (saved) {
      await releaseStaleCartLocks(input.store, record, now, guard)
      return true
    }
  }
  throw new Error('connector-workflow-revision-conflict')
}

function settleOwnerCartCheck(record: ConnectorWorkflowRecord, now: number) {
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
  return connectorWorkflowRecordSchema.parse(updated)
}

/**
 * The owner's check covers the whole supplier cart, so older requests of the same portal and
 * account stop holding the lock too. A running recovery or a journal native restoration still
 * drives keeps its own, and a journal is only settled for the account the owner checked.
 */
async function releaseStaleCartLocks(
  store: ConnectorWorkflowStore,
  checked: ConnectorWorkflowRecord,
  now: number,
  guard: () => void
): Promise<void> {
  const account = checked.cartRecovery?.accountFingerprint
  for (const record of (await store.readOriginWorkflows?.(checked.origin)) ?? []) {
    guard()
    const journal = record.cartRecovery
    const open = journal && journal.verifiedAt === undefined
    if (
      record.taskId === checked.taskId ||
      record.recovery?.state === 'running' ||
      (open &&
        (!journal.manualReviewRequired || !account || journal.accountFingerprint !== account)) ||
      (!open && !connectorWorkflowHasCartRestorationLock(record))
    ) {
      continue
    }
    try {
      await withPegolottiDatabaseAuthority(guard, () =>
        store.saveWorkflow(settleOwnerCartCheck(record, now), record.revision)
      )
    } catch {
      // That request keeps its lock and can still be confirmed on its own.
      guard()
    }
  }
}
