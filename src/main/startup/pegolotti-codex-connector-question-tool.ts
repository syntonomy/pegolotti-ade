import { createHash } from 'node:crypto'
import { z } from 'zod'
import { translateMain } from '../i18n/main-i18n'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../shared/orchestration/orchestration-runtime-capabilities'
import type {
  AsyncCodexStructuredDynamicToolResolver,
  CodexStructuredDynamicToolCall,
  CodexStructuredDynamicToolOrigin
} from '../codex/structured/tools/codex-structured-dynamic-tool'
import { currentPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveOrcaSessionParty } from '../runtime/orchestration/addressing/orchestration-party'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { ORCHESTRATION_ASK_METHODS } from '../runtime/rpc/methods/orchestration/messaging/ask-methods'
import { readActingSessionRecord } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'
import { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'

const input = z.strictObject({ question: z.string().trim().min(1).max(4000) })
const asked = z.object({ messageId: z.string().min(1), pending: z.literal(true) })

const refused = () => ({
  success: false,
  text: translateMain(
    'pegolotti.startup.connectorNative.questionRefused',
    'The question could not be sent: this task or its authorization has changed. Report the missing information with worker_done.'
  )
})

/** Asks the coordinator without waiting: the answer arrives as a new message that wakes this worker. */
export async function askPegolottiConnectorCoordinator(
  runtime: OrcaRuntimeService,
  origin: CodexStructuredDynamicToolOrigin,
  call: CodexStructuredDynamicToolCall,
  isCurrent: () => boolean
): Promise<{ success: boolean; text: string }> {
  const parsed = input.safeParse(call.arguments)
  const guards = currentPegolottiDatabaseAuthority()
  if (!parsed.success || guards.length === 0) {
    return refused()
  }
  const assertAuthority = () => {
    call.signal.throwIfAborted()
    for (const guard of guards) {
      guard()
    }
    if (!isCurrent()) {
      throw new Error('Cette tâche de connecteur a changé.')
    }
  }
  try {
    assertAuthority()
    const { record, sessionId } = await readActingSessionRecord(
      runtime,
      origin.sessionId,
      'orchestration.ask'
    )
    assertAuthority()
    if (record.location.workspaceId !== origin.workspaceId) {
      return refused()
    }
    const caller = resolveOrcaSessionParty(sessionId, runtime.getOrchestrationDb())
    const requestId = createHash('sha256')
      .update(JSON.stringify([call.acquisitionGeneration, call.threadId, call.turnId, call.callId]))
      .digest('hex')
    const response = await new RpcDispatcher({
      runtime,
      methods: ORCHESTRATION_ASK_METHODS
    }).dispatch(
      {
        id: `pegolotti-question-${requestId}`,
        authToken: '',
        method: 'orchestration.ask',
        orchestrationRequestId: `pegolotti-question-${requestId}`,
        orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
        orchestrationCompatibilityEvidence: { agentSessionId: sessionId },
        params: { from: caller.address, question: parsed.data.question, wait: false }
      },
      {
        signal: call.signal,
        beforeInvoke(admitted) {
          assertAuthority()
          if (
            admitted?.kind === 'peer' ||
            admitted?.sessionId !== sessionId ||
            admitted.address !== caller.address ||
            admitted.workspaceId !== origin.workspaceId
          ) {
            throw new Error('L’identité de cet ouvrier a changé.')
          }
        }
      }
    )
    assertAuthority()
    const receipt = response.ok ? asked.safeParse(response.result) : null
    if (!receipt?.success) {
      return refused()
    }
    return {
      success: true,
      text: JSON.stringify({
        questionId: receipt.data.messageId,
        pending: true,
        next: translateMain(
          'pegolotti.startup.connectorNative.questionNext',
          'End your turn now. The coordinator’s answer arrives as a new message and wakes you; do not wait or check for it.'
        )
      })
    }
  } catch {
    return refused()
  }
}

export function pegolottiCodexConnectorQuestionTool(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): AsyncCodexStructuredDynamicToolResolver {
  return async (origin) => {
    const scope = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin)
    if (!scope) {
      return
    }
    return {
      descriptor: {
        name: 'question_coordinateur',
        get description() {
          return translateMain(
            'pegolotti.startup.connectorNative.questionDescription',
            'Ask the connector coordinator a question you cannot settle from the task, the contract or your observations, then end your turn. Its answer arrives as a new message. No shell command or identifier is needed. Never put credentials, cookies or tokens in the question.'
          )
        },
        inputSchema: z.toJSONSchema(input)
      },
      invoke: (call) => askPegolottiConnectorCoordinator(runtime, origin, call, scope.isCurrent)
    }
  }
}
