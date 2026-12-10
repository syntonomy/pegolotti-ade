import type { DispatchContextRow } from '../runtime/orchestration/db/orchestration-records'
import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import type { ConnectorRecoveryWorker } from './connector-workflow-recovery-worker'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'

export async function refreshRetriedConnectorOwner(
  context: Pick<ConnectorWorkflowContext, 'store' | 'taskId' | 'origin'>,
  observe: Parameters<typeof refreshConnectorRecoveryOwner>[2],
  db: OrchestrationDb,
  priorId: string,
  assertCurrent: () => void
): Promise<void> {
  const next = db.getDispatchContext(context.taskId)
  if (next && next.id !== priorId) {
    await refreshConnectorRecoveryOwner(
      context,
      next,
      observe,
      assertCurrent,
      false,
      () => db.getDispatchContext(context.taskId)?.id
    )
  }
}

export async function refreshConnectorRecoveryOwner(
  context: Pick<ConnectorWorkflowContext, 'store' | 'taskId' | 'origin'>,
  dispatch: DispatchContextRow,
  observe: (
    dispatch: DispatchContextRow,
    assertCurrent: () => void
  ) => Promise<ConnectorRecoveryWorker>,
  assertCurrent: () => void,
  accepted = false,
  currentDispatch?: () => string | undefined
): Promise<void> {
  const assertOwnerCurrent = () => {
    assertCurrent()
    if (currentDispatch && currentDispatch() !== dispatch.id) {
      throw new Error('connector-workflow-recovery-attempt-changed')
    }
  }
  try {
    const observed = await observe(dispatch, assertOwnerCurrent)
    assertOwnerCurrent()
    if (!observed.owner || (observed.state !== 'idle' && observed.state !== 'working')) {
      return
    }
    await mutateConnectorWorkflow(
      {
        ...context,
        owner: observed.owner,
        current: () => {
          assertOwnerCurrent()
          if (observed.current && !observed.current()) {
            throw new Error('connector-workflow-worker-changed')
          }
          return true
        }
      },
      () => {}
    )
  } catch (error) {
    assertOwnerCurrent()
    if (!accepted) {
      throw error
    }
  }
}
