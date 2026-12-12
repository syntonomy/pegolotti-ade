import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import {
  connectorRecoveryNeedsUser,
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
      value.recovery = {
        attempts: value.recovery?.attempts ?? 0,
        limit: 8,
        signature: input.evidence.key,
        signatures: value.recovery?.signatures ?? [],
        nextAt: input.now,
        state,
        code
      }
    })
    input.ports.publish()
  }
}

export async function recordConnectorRecoveryWorking(
  context: ConnectorWorkflowContext,
  questionPending: () => boolean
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
    !['waiting-user', 'blocked'].includes(record.recovery.state) ||
    record.owner.dispatchId !== context.owner.dispatchId ||
    record.owner.sessionId !== context.owner.sessionId ||
    record.owner.fence !== context.owner.fence ||
    steps.some((step) => step.state === 'waiting-user') ||
    connectorRecoveryNeedsUser(code) ||
    connectorRecoveryNeedsUser(record.recovery.code ?? '') ||
    [
      'portal-user-action-required',
      'portal-authority-unverified',
      'connector-owner-unverified'
    ].includes(record.recovery.code ?? '')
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
