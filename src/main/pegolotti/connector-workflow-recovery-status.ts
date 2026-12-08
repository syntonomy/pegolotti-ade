import type { ConnectorWorkflowContext } from './connector-workflow-authoring'
import {
  connectorRecoveryFailure,
  connectorRecoveryNeedsUser
} from './connector-workflow-recovery-policy'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'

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
  if (
    record?.recovery?.state !== 'waiting-user' ||
    record.owner.dispatchId !== context.owner.dispatchId ||
    record.owner.sessionId !== context.owner.sessionId ||
    record.owner.fence !== context.owner.fence ||
    [...record.steps, ...record.roles.flatMap((role) => role.steps)].some(
      (step) => step.state === 'waiting-user'
    ) ||
    connectorRecoveryNeedsUser(connectorRecoveryFailure(record).code) ||
    connectorRecoveryNeedsUser(record.recovery.code ?? '') ||
    [
      'ai-configuration-required',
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
      code: connectorRecoveryFailure(record).code
    }
  }
  const saved = await withPegolottiDatabaseAuthority(guard, () =>
    context.store.saveWorkflow(updated, record.revision)
  )
  guard()
  return Boolean(saved)
}
