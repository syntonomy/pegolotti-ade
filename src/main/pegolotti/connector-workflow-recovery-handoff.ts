import type { DispatchContextRow } from '../runtime/orchestration/db/orchestration-records'
import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import type { ConnectorRecoveryWorker } from './connector-workflow-recovery-worker'

export async function refreshConnectorRecoveryOwner(
  context: Pick<ConnectorWorkflowContext, 'store' | 'taskId' | 'origin'>,
  dispatch: DispatchContextRow,
  observe: (
    dispatch: DispatchContextRow,
    assertCurrent: () => void
  ) => Promise<ConnectorRecoveryWorker>,
  assertCurrent: () => void,
  accepted = false
): Promise<void> {
  try {
    const observed = await observe(dispatch, assertCurrent)
    assertCurrent()
    if (!observed.owner || (observed.state !== 'idle' && observed.state !== 'working')) {
      return
    }
    await mutateConnectorWorkflow(
      {
        ...context,
        owner: observed.owner,
        current: () => {
          assertCurrent()
          if (observed.current && !observed.current()) {
            throw new Error('connector-workflow-worker-changed')
          }
          return true
        }
      },
      () => {}
    )
  } catch (error) {
    assertCurrent()
    if (!accepted) {
      throw error
    }
  }
}
