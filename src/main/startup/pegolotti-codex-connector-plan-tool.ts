import { z } from 'zod'
import type { AsyncCodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'

const input = z.strictObject({
  explanation: z.string().trim().min(1).max(1000).optional(),
  plan: z
    .array(
      z.strictObject({
        step: z.string().trim().min(1).max(240),
        status: z.enum(['pending', 'in_progress', 'completed'])
      })
    )
    .min(1)
    .max(32)
})
const unavailable = {
  success: false,
  text: JSON.stringify({ code: 'connector-plan-unavailable' })
}

export function pegolottiCodexConnectorPlanTool(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): AsyncCodexStructuredDynamicToolResolver {
  const allowed = (scope: Awaited<ReturnType<typeof pegolottiCodexConnectorWorkerOrigin>>) => {
    const status =
      scope &&
      runtime.getOrchestrationDb().getTask(scope.request.taskId, scope.request.runId)?.status
    return (
      scope &&
      scope.isCurrent() &&
      scope.isCoordinatorCurrent() &&
      (status === 'dispatched' || status === 'completed')
    )
  }
  return async (origin) => {
    const initial = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin, {
      allowCompleted: true
    })
    if (!allowed(initial)) {
      return
    }
    return {
      descriptor: {
        name: 'mettre_a_jour_plan_connecteur',
        description:
          'Update this connector task’s checklist when Codex update_plan is unavailable. Send the full plan with pending, in_progress or completed steps and an optional explanation. Keep labels free of private account data. This records agent progress in the native journal; it never validates supplier capabilities, activation or import. Continue updating the same plan while following native results after delivery.',
        inputSchema: z.toJSONSchema(input)
      },
      async invoke(call) {
        const parsed = input.safeParse(call.arguments)
        if (
          !parsed.success ||
          Buffer.byteLength(JSON.stringify(call.arguments)) > 16 * 1024 ||
          call.signal.aborted ||
          call.sessionId !== origin.sessionId ||
          call.workspaceId !== origin.workspaceId ||
          call.fence !== origin.fence
        ) {
          return unavailable
        }
        const scope = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin, {
          allowCompleted: true
        })
        if (
          !scope ||
          !initial ||
          !allowed(scope) ||
          call.signal.aborted ||
          scope.profileId !== initial.profileId ||
          scope.request.taskId !== initial.request.taskId ||
          scope.request.runId !== initial.request.runId ||
          scope.dispatchId !== initial.dispatchId ||
          scope.workerSessionId !== initial.workerSessionId
        ) {
          return unavailable
        }
        return { success: true, text: JSON.stringify({ status: 'plan-recorded' }) }
      }
    }
  }
}
