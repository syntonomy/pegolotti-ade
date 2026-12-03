import type { z } from 'zod'
import type { TaskCreateParams } from '../../../../../../shared/rpc-contract/orchestration/orchestration-params'
import type { TaskRow } from '../../../../orchestration/db/orchestration-records'
import type { RpcContext } from '../../../core'
import { taskCreateAccess } from '../access/run-access-rules'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { OrchestrationTaskCreationRefused } from '../../../../orchestration/db/tasks/task-creation-contract'
import { orchestrationCallerIdentity } from '../runs/run-scope'

type TaskCreationOptions = {
  stableTask?: { id: string; specPrefix: string }
  requiredRunObjective?: string
  assertCurrent?: () => void
}

export function createOrchestrationTask(
  params: z.infer<typeof TaskCreateParams>,
  ctx: RpcContext,
  options: TaskCreationOptions = {}
): TaskRow {
  const { orchestrationCaller, runtime } = ctx
  const db = runtime.getOrchestrationDb()
  const { run, deps } = taskCreateAccess({
    params,
    ctx,
    caller: params.callerTerminalHandle
  })
  if (options.requiredRunObjective && run.objective !== options.requiredRunObjective) {
    throw new OrchestrationError(
      'request_mismatch',
      'The Run objective no longer matches this task.'
    )
  }
  const stable = options.stableTask
  if (stable) {
    const existing = db.getTask(stable.id)
    if (
      !params.spec.startsWith(`${stable.specPrefix}\n`) ||
      (existing &&
        (existing.run_id !== run.id || !existing.spec.startsWith(`${stable.specPrefix}\n`)))
    ) {
      throw new OrchestrationError(
        'request_mismatch',
        'This task reference belongs to another request.'
      )
    }
  }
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
  options.assertCurrent?.()
  try {
    return db.createTask(
      {
        ...(stable ? { id: stable.id } : {}),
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
      },
      { run, ...(stable && { stableSpecPrefix: stable.specPrefix }) }
    )
  } catch (error) {
    if (!(error instanceof OrchestrationTaskCreationRefused)) {
      throw error
    }
    const current = taskCreateAccess({ params, ctx, caller: params.callerTerminalHandle })
    const conflicting = stable && db.getTask(stable.id)
    if (
      conflicting &&
      (conflicting.run_id !== current.run.id ||
        !conflicting.spec.startsWith(`${stable.specPrefix}\n`))
    ) {
      throw new OrchestrationError(
        'request_mismatch',
        'This task reference belongs to another request.'
      )
    }
    throw new OrchestrationError('consumer_fenced', 'Task authorization changed before its write.')
  }
}
