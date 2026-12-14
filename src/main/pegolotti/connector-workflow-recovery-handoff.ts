import type { DispatchContextRow } from '../runtime/orchestration/db/orchestration-records'
import type {
  ConnectorWorkflowOwner,
  ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import {
  mutateConnectorWorkflow,
  saveConnectorWorkflowDraft,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import { connectorWorkflowStep } from './connector-workflow-plan'
import type { ConnectorRecoveryWorker } from './connector-workflow-recovery-worker'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'

/** A settled attempt whose session left keeps the stored owner of that same Dispatch. */
export function connectorRecoveryOwner(
  worker: ConnectorRecoveryWorker,
  record: Pick<ConnectorWorkflowRecord, 'owner'> | null,
  dispatchId: string
): ConnectorWorkflowOwner | undefined {
  return (
    worker.owner ??
    (worker.state === 'settled' && record?.owner.dispatchId === dispatchId
      ? record.owner
      : undefined)
  )
}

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

/** A settled worker's own draft from before the workflow registry is kept as the native draft. */
export async function adoptConnectorLegacyDraft(
  context: ConnectorWorkflowContext,
  worker: ConnectorRecoveryWorker,
  record: ConnectorWorkflowRecord | null,
  assertCurrent: () => void
): Promise<ConnectorWorkflowRecord | null> {
  if (record?.draft || worker.state !== 'settled' || !worker.legacyDraft) {
    return record
  }
  const draft = await worker.legacyDraft()
  assertCurrent()
  if (!draft) {
    return record
  }
  const saved = await saveConnectorWorkflowDraft({
    ...context,
    blob: draft.manifest,
    tests: draft.tests
  })
  const failure = draft.failure
  return failure
    ? mutateConnectorWorkflow(context, (value) => {
        Object.assign(connectorWorkflowStep(value, failure.phase), {
          state: 'needs-fix',
          blockedBy: [],
          diagnosticCode: failure.code
        })
      })
    : saved
}
