import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import {
  connectorRecoveryNeedsUser,
  holdConnectorRecovery,
  scheduleConnectorTransientRecovery,
  type ConnectorRecoveryEvidence
} from './connector-workflow-recovery-policy'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import type { ConnectorWorkflowRecoveryPorts } from './connector-workflow-recovery-contract'

export function createConnectorRecoveryPause(input: {
  context: ConnectorWorkflowContext
  record: ConnectorWorkflowRecord
  evidence: ConnectorRecoveryEvidence
  now: number
  ports: Pick<ConnectorWorkflowRecoveryPorts, 'publish' | 'noticeBlocked'>
}) {
  return async (state: 'blocked' | 'waiting-user', code: string) => {
    const prior = input.record.recovery
    const unchanged = prior?.state === state && prior.code === code
    input.ports.noticeBlocked?.(input.context.origin, code, unchanged ? prior.nextAt : input.now)
    if (unchanged) {
      return
    }
    await mutateConnectorWorkflow(input.context, (value) => {
      // The commit the last attempt ran on, not the one observing its end.
      const build =
        value.recovery?.build ?? (state === 'blocked' ? input.evidence.build : undefined)
      value.recovery = {
        attempts: value.recovery?.attempts ?? 0,
        limit: 8,
        signature: input.evidence.key,
        signatures: value.recovery?.signatures ?? [],
        nextAt: input.now,
        state,
        code,
        ...(build && { build })
      }
    })
    input.ports.publish()
  }
}

type ConnectorRecoveryHoldInput = {
  context: ConnectorWorkflowContext
  record: ConnectorWorkflowRecord
  evidence: ConnectorRecoveryEvidence
  now: number
  ports: Pick<ConnectorWorkflowRecoveryPorts, 'publish' | 'quotaHold'> & { manual?: true }
}

/** The agent queue recovery resumes the turn once the AI quota is back; no attempt is spent.
 *  The owner's Retry, a pause shown to the owner and an expired hold go through the normal decision. */
export async function holdConnectorRecoveryForQuota(
  input: ConnectorRecoveryHoldInput,
  assertCurrent: () => void
): Promise<boolean> {
  const prior = input.record.recovery
  if (input.ports.manual || prior?.state === 'waiting-user' || prior?.state === 'blocked') {
    return false
  }
  const quota = await input.ports.quotaHold?.(input.context.owner.sessionId)
  assertCurrent()
  if (!quota) {
    return false
  }
  if (prior?.state === 'scheduled' && prior.code === 'ai-usage-limit') {
    // The queue recovery may never lift the pause (slept workspace, unknown reset), so it is bounded.
    return prior.nextAt > input.now
  }
  await mutateConnectorWorkflow(input.context, (value) => {
    holdConnectorRecovery(
      value,
      input.evidence,
      'ai-usage-limit',
      Math.max(quota.resetsAt ?? 0, input.now + 15 * 60_000)
    )
  })
  input.ports.publish()
  return true
}

export async function scheduleConnectorRecoveryRetry(input: ConnectorRecoveryHoldInput) {
  await mutateConnectorWorkflow(input.context, (value) => {
    scheduleConnectorTransientRecovery(value, input.evidence, input.now)
  })
  input.ports.publish()
}

export async function recordConnectorRecoveryWorking(
  context: ConnectorWorkflowContext,
  questionPending: () => boolean,
  portalSignedIn: () => boolean = () => false
): Promise<boolean> {
  const guard = () => {
    if (!context.current() || questionPending()) {
      throw new Error('connector-workflow-recovery-changed')
    }
  }
  if (questionPending()) {
    return false
  }
  guard()
  const record = await context.store.readWorkflow(context.taskId, context.origin)
  guard()
  const steps = record ? [...record.steps, ...record.roles.flatMap((role) => role.steps)] : []
  const code =
    steps.find(
      (step) => (step.state === 'needs-fix' || step.state === 'waiting-user') && step.diagnosticCode
    )?.diagnosticCode ?? 'workflow-incomplete'
  if (
    !record?.recovery ||
    !(
      ['waiting-user', 'blocked'].includes(record.recovery.state) ||
      (record.recovery.state === 'scheduled' && record.recovery.code === 'ai-usage-limit')
    ) ||
    record.owner.dispatchId !== context.owner.dispatchId ||
    record.owner.sessionId !== context.owner.sessionId ||
    record.owner.fence !== context.owner.fence ||
    steps.some((step) => step.state === 'waiting-user') ||
    connectorRecoveryNeedsUser(code) ||
    connectorRecoveryNeedsUser(record.recovery.code ?? '') ||
    ['portal-authority-unverified', 'connector-owner-unverified'].includes(
      record.recovery.code ?? ''
    ) ||
    // A busy worker alone does not prove the sign-in; ADE's own verified portal session does.
    (record.recovery.code === 'portal-user-action-required' && !portalSignedIn())
  ) {
    return false
  }
  const updated = {
    ...record,
    updatedAt: Date.now(),
    recovery: {
      ...record.recovery,
      state: 'running' as const,
      code
    }
  }
  const saved = await withPegolottiDatabaseAuthority(guard, () =>
    context.store.saveWorkflow(updated, record.revision)
  )
  guard()
  return Boolean(saved)
}

/** An activation receipt ends recovery: the stored dossier says so too, not only the overview. */
export async function settleActivatedConnectorWorkflow(
  ports: Pick<ConnectorWorkflowRecoveryPorts, 'store' | 'publish'>,
  target: { taskId: string; origin: string; dispatch: { id: string } },
  assertCurrent: () => void
): Promise<void> {
  const record = await ports.store.readWorkflow(target.taskId, target.origin)
  assertCurrent()
  const activation = record?.steps.find(({ phase }) => phase === 'activer')
  if (
    !record ||
    record.owner.dispatchId !== target.dispatch.id ||
    // A locked step is re-locked at each read, so only a ready one is worth writing.
    (!record.recovery && activation?.state !== 'ready')
  ) {
    return
  }
  const updated = structuredClone(record)
  delete updated.recovery
  const step = updated.steps.find(({ phase }) => phase === 'activer')
  if (step?.state === 'ready') {
    Object.assign(step, { state: 'verified', blockedBy: [], proofKind: 'native-activation' })
    delete step.diagnosticCode
  }
  updated.updatedAt = Date.now()
  const saved = await withPegolottiDatabaseAuthority(assertCurrent, () =>
    ports.store.saveWorkflow(updated, record.revision)
  )
  assertCurrent()
  if (saved) {
    ports.publish()
  }
}
