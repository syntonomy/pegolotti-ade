import { z } from 'zod'
import { PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES } from '../../shared/pegolotti-connector-program'
import type { AsyncCodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { connectorProgramTestSchema } from '../pegolotti/connector-program-recipe'
import { isScopedConnectorRepair } from '../pegolotti/connector-repair-scope'
import { validateConnectorAuthoring } from '../pegolotti/connector-workflow-validation'
import { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'

const input = z.strictObject({
  manifeste: z.string().min(1).max(PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES),
  tests: z.array(connectorProgramTestSchema).max(48).default([]),
  etape: z.enum(['fictive', 'portail']).optional(),
  panierReel: z.literal(true).optional()
})

export function pegolottiCodexConnectorTestTool(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): AsyncCodexStructuredDynamicToolResolver {
  return async (origin) => {
    const own = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin)
    if (!own || own.request.repair?.diagnosis) {
      return
    }
    return {
      descriptor: {
        name: 'tester_manifeste_connecteur',
        description:
          'Test this task’s connector before immutable delivery. Provide fictional cases for every script: role, input, responses, expected output and expected writes. Never include account credentials or real customer documents. Reads and writes in these cases use an isolated fixture transport. Use etape:"fictive" for fictional scripts and integration recipe first, then etape:"portail" for authenticated coverage. Read the matching step skill from consulter_contrat_connecteur. A prerequisite that has not passed blocks the next stage; it is not a failed test. For a declared cart, panierReel:true performs a scope-bound reversible quantity/add/remove probe and restores the complete baseline; it never submits an order or payment. The delivery requires its successful restoration receipt, returning the failing stage and safe field diagnostics. Successful tests are bound to this manifest and task attempt; changed scripts must be tested again.',
        inputSchema: z.toJSONSchema(input)
      },
      async invoke(call) {
        const parsed = input.safeParse(call.arguments)
        const scope = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin)
        const current = () =>
          !call.signal.aborted &&
          call.sessionId === origin.sessionId &&
          call.workspaceId === origin.workspaceId &&
          call.fence === origin.fence &&
          scope?.isCurrent() === true &&
          runtime.getOrchestrationDb().getTask(scope.request.taskId)?.status === 'dispatched'
        if (
          !parsed.success ||
          !scope ||
          !current() ||
          (parsed.data.panierReel && isScopedConnectorRepair(scope.request.repair)) ||
          Buffer.byteLength(JSON.stringify(call.arguments)) > 1024 * 1024 ||
          Buffer.byteLength(parsed.data.manifeste) > PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES
        ) {
          return { success: false, text: JSON.stringify({ code: 'connector_test_unavailable' }) }
        }
        const result = await validateConnectorAuthoring({
          blob: parsed.data.manifeste,
          profileId: scope.profileId,
          request: scope.request,
          store: pegolottiConnectorStoreForProfile(scope.profileId),
          scopeKey: JSON.stringify([
            scope.profileId,
            scope.request.taskId,
            scope.dispatchId,
            scope.workerSessionId
          ]),
          current,
          tests: parsed.data.tests,
          mode: 'test',
          liveCart: parsed.data.panierReel,
          phase: parsed.data.etape,
          workflow: {
            store: pegolottiConnectorStoreForProfile(scope.profileId),
            owner: {
              dispatchId: scope.dispatchId,
              sessionId: scope.workerSessionId,
              fence: origin.fence
            },
            report: (event) => {
              if (current()) {
                getLogs().report(event)
              }
            }
          }
        })
        return { success: result.success, text: JSON.stringify(result.report) }
      }
    }
  }
}
