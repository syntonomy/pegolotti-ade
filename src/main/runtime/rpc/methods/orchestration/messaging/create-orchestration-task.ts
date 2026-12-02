import type { z } from 'zod'
import type { TaskCreateParams } from '../../../../../../shared/rpc-contract/orchestration/orchestration-params'
import type { TaskRow } from '../../../../orchestration/db/orchestration-records'
import type { RpcContext } from '../../../core'
import type { taskCreateAccess } from '../access/run-access-rules'
import { orchestrationCallerIdentity } from '../runs/run-scope'

export function createOrchestrationTask(
  params: z.infer<typeof TaskCreateParams>,
  { orchestrationCaller, runtime }: RpcContext,
  { run, deps }: ReturnType<typeof taskCreateAccess>,
  taskId?: string
): TaskRow {
  // A handle-less session creates root Tasks: Task lineage is recorded by terminal only.
  const creatorHandle = params.callerTerminalHandle
    ? orchestrationCallerIdentity(runtime, {
        handle: params.callerTerminalHandle,
        session: orchestrationCaller,
        paneKey: null
      }).terminalHandle
    : null
  const creatorAuthority = creatorHandle
    ? runtime.getOrchestrationDispatchAuthority(creatorHandle)
    : null
  return runtime.getOrchestrationDb().createTask({
    ...(taskId ? { id: taskId } : {}),
    spec: params.spec,
    taskTitle: params.taskTitle,
    displayName: params.displayName,
    deps,
    parentId: params.parent,
    createdByTerminalHandle: creatorHandle ?? undefined,
    ...(creatorAuthority?.paneKey && creatorAuthority.processIncarnation
      ? {
          createdByPaneKey: creatorAuthority.paneKey,
          createdByProcessIncarnation: creatorAuthority.processIncarnation,
          createdByRunGeneration: run.consumer_generation
        }
      : {}),
    runId: run.id
  })
}
