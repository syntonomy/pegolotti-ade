import { createHash } from 'node:crypto'
import { z } from 'zod'
import { translateMain } from '../i18n/main-i18n'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { isPegolottiBotTemplate } from '../../shared/bots/bot-template-catalog/pegolotti'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../shared/orchestration/orchestration-runtime-capabilities'
import type {
  CodexStructuredDynamicTool,
  CodexStructuredDynamicToolOrigin,
  CodexStructuredDynamicToolResolver
} from '../codex/structured/tools/codex-structured-dynamic-tool'
import { currentPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveOrcaSessionParty } from '../runtime/orchestration/addressing/orchestration-party'
import {
  findCallerSettledWorkerDispatch,
  findCallerWorkerDispatches
} from '../runtime/orchestration/db/runs/worker-run-binding'
import { dispatchReportMailbox } from '../runtime/orchestration/workers/reports/dispatch-report-mailbox'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { guardOrchestrationWorkerDoneMutation } from '../runtime/rpc/methods/orchestration/access/orchestration-method-access'
import { ORCHESTRATION_SEND_METHODS } from '../runtime/rpc/methods/orchestration/messaging/send-methods'
import { readActingSessionRecord } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'

const input = z
  .strictObject({
    outcome: z.enum(['succeeded', 'failed']),
    report: z.string().trim().min(1).max(16000),
    blockedCode: z
      .string()
      .regex(/^[a-z][a-z0-9._-]{0,95}$/)
      .optional()
  })
  .refine((value) => value.blockedCode === undefined || value.outcome === 'failed')
const settlement = z.object({
  lifecycle: z.object({
    action: z.enum(['completed', 'failed']),
    taskId: z.string(),
    dispatchId: z.string()
  })
})
const descriptor = {
  name: 'worker_done',
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.worker.report.tool.223b270bf0',
      'Explicitly report completion of the task delegated to you and its verified result. Set outcome=succeeded when completed or failed when it cannot be completed, and provide report with facts, limits and missing data. When blocked, also set blockedCode to the native diagnostic code, or app-correction-required for a missing engine capability. This native tool sends the report to the coordinator and settles this task; no shell command or identifier is needed. Leave other tasks and pending requests open.'
    )
  },
  inputSchema: z.toJSONSchema(input)
}
type ReportStage =
  | 'input'
  | 'authority'
  | 'caller'
  | 'dispatch'
  | 'rpc-registry'
  | 'rpc-admission'
  | 'commit'
  | 'settlement'
type ReportRefusal =
  | 'invalid_report'
  | 'missing_tool_authority'
  | 'caller_changed'
  | 'dispatch_missing'
  | 'dispatch_ambiguous'
  | 'dispatch_changed'
  | 'task_changed'
  | 'rpc_refused'
  | 'settlement_unconfirmed'
  | 'report_unavailable'

const refuse = (code: ReportRefusal, stage: ReportStage, rpcCode?: string) => ({
  success: false,
  text: JSON.stringify({
    code,
    stage,
    message: translateMain(
      'pegolotti.startup.pegolotti.codex.worker.report.tool.1de91635d7',
      'This task or its authorization has changed. No completion result has been confirmed.'
    ),
    ...(rpcCode && /^[a-z][a-z0-9_]{0,63}$/.test(rpcCode) ? { rpcCode } : {})
  })
})

// A late or repeated report must end the worker's turn instead of inviting retries.
const alreadyClosed = (dispatch: { task_id: string; id: string; status: string } | undefined) => ({
  success: true,
  text: JSON.stringify({
    action: 'already-closed',
    ...(dispatch && {
      taskId: dispatch.task_id,
      dispatchId: dispatch.id,
      dispatchStatus: dispatch.status
    }),
    message: dispatch
      ? translateMain(
          'pegolotti.startup.pegolotti.codex.worker.report.tool.5b0e4f1c2a',
          'This task is already closed: its result was recorded or it was reassigned. This report was not sent again. Stop working on it now and end your turn.'
        )
      : translateMain(
          'pegolotti.startup.pegolotti.codex.worker.report.tool.8d3a6c07e9',
          'No delegated task is open in this conversation, so there is nothing to settle. Results recorded with the business tools stand. End your turn now.'
        )
  })
})

export function pegolottiCodexWorkerReportTool(
  runtime: OrcaRuntimeService
): CodexStructuredDynamicToolResolver {
  return (origin) => {
    const bot = botOfHomeWorkspace(runtime.bots.list(), origin.workspaceId)
    if (
      !bot ||
      (!bot.pegolottiManagedRole && !isPegolottiBotTemplate(bot.templateId)) ||
      bot.agent !== 'codex' ||
      bot.hostId !== LOCAL_EXECUTION_HOST_ID ||
      bot.paused
    ) {
      return undefined
    }
    const { id: botId, pegolottiManagedRole: role, templateId } = bot
    return createPegolottiWorkerReportTool(runtime, origin, () => {
      const current = botOfHomeWorkspace(runtime.bots.list(), origin.workspaceId)
      if (
        !runtime.bots.enabled() ||
        current?.id !== botId ||
        current.pegolottiManagedRole !== role ||
        current.templateId !== templateId ||
        current.agent !== 'codex' ||
        current.hostId !== LOCAL_EXECUTION_HOST_ID ||
        current.paused
      ) {
        throw new Error('Cet assistant ne peut plus rendre ce rapport.')
      }
    })
  }
}

export function createPegolottiWorkerReportTool(
  runtime: OrcaRuntimeService,
  origin: CodexStructuredDynamicToolOrigin,
  assertParticipant: () => void
): CodexStructuredDynamicTool {
  return {
    descriptor,
    async invoke(call) {
      const parsed = input.safeParse(call.arguments)
      const guards = currentPegolottiDatabaseAuthority()
      if (!parsed.success) {
        return refuse('invalid_report', 'input')
      }
      if (guards.length === 0) {
        return refuse('missing_tool_authority', 'authority')
      }
      let stage: ReportStage = 'authority'
      let refusal: ReportRefusal = 'report_unavailable'
      const assertAuthority = () => {
        call.signal.throwIfAborted()
        for (const guard of guards) {
          guard()
        }
        assertParticipant()
      }
      try {
        assertAuthority()
        stage = 'caller'
        const { record, sessionId } = await readActingSessionRecord(
          runtime,
          origin.sessionId,
          'orchestration.send'
        )
        assertAuthority()
        if (record.location.workspaceId !== origin.workspaceId || sessionId !== origin.sessionId) {
          return refuse('caller_changed', 'caller')
        }
        const db = runtime.getOrchestrationDb()
        const caller = {
          ...resolveOrcaSessionParty(sessionId, db),
          sessionId,
          workspaceId: record.location.workspaceId
        }
        const ownDispatch = () => {
          const dispatches = findCallerWorkerDispatches(db, caller)
          const dispatch = dispatches.length === 1 ? dispatches[0] : undefined
          if (!dispatch) {
            refusal = dispatches.length === 0 ? 'dispatch_missing' : 'dispatch_ambiguous'
            throw new Error('Aucune tâche déléguée unique ne peut être confirmée.')
          }
          if (
            dispatch.contract_version !== ORCHESTRATION_CONTRACT_VERSION ||
            dispatch.assignee_orca_session_id !== caller.orcaSessionId
          ) {
            refusal = 'dispatch_changed'
            throw new Error('Aucune tâche déléguée unique ne peut être confirmée.')
          }
          const task = db.getTask(dispatch.task_id)
          if (!task || task.run_id !== dispatch.run_id || !db.getRun(dispatch.run_id)) {
            refusal = 'task_changed'
            throw new Error('La tâche déléguée n’est plus disponible.')
          }
          return { dispatch, task }
        }
        stage = 'dispatch'
        if (findCallerWorkerDispatches(db, caller).length === 0) {
          return alreadyClosed(findCallerSettledWorkerDispatch(db, caller))
        }
        const { dispatch, task } = ownDispatch()
        stage = 'rpc-registry'
        const methods = ORCHESTRATION_SEND_METHODS.map((method) =>
          guardOrchestrationWorkerDoneMutation(method, () => {
            stage = 'commit'
            assertAuthority()
          })
        )
        const requestId = createHash('sha256')
          .update(
            JSON.stringify([
              call.acquisitionGeneration,
              call.threadId,
              call.turnId,
              call.callId,
              dispatch.id
            ])
          )
          .digest('hex')
        const dispatcher = new RpcDispatcher({ runtime, methods })
        stage = 'rpc-admission'
        const response = await dispatcher.dispatch(
          {
            id: `pegolotti-report-${requestId}`,
            authToken: '',
            method: 'orchestration.send',
            orchestrationRequestId: `pegolotti-report-${requestId}`,
            orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
            orchestrationCompatibilityEvidence: { agentSessionId: sessionId },
            params: {
              from: caller.address,
              to: dispatchReportMailbox(db, dispatch),
              run: dispatch.run_id,
              type: 'worker_done',
              subject: task.task_title ?? task.display_name ?? 'Rapport de tâche Pegolotti',
              body: parsed.data.report,
              payload: JSON.stringify({
                taskId: task.id,
                dispatchId: dispatch.id,
                outcome: parsed.data.outcome,
                ...(parsed.data.blockedCode && { blockedCode: parsed.data.blockedCode })
              })
            }
          },
          {
            signal: call.signal,
            beforeInvoke(admitted) {
              stage = 'rpc-admission'
              assertAuthority()
              if (
                admitted?.kind === 'peer' ||
                admitted?.sessionId !== sessionId ||
                admitted.address !== caller.address ||
                admitted.paneKey !== caller.paneKey ||
                admitted.workspaceId !== origin.workspaceId ||
                ownDispatch().dispatch.id !== dispatch.id
              ) {
                throw new Error('La tâche déléguée ou son identité a changé.')
              }
            }
          }
        )
        assertAuthority()
        if (!response.ok) {
          return refuse('rpc_refused', stage, response.error.code)
        }
        stage = 'settlement'
        const result = settlement.safeParse(response.result)
        if (
          !result?.success ||
          result.data.lifecycle.taskId !== task.id ||
          result.data.lifecycle.dispatchId !== dispatch.id ||
          result.data.lifecycle.action !==
            (parsed.data.outcome === 'succeeded' ? 'completed' : 'failed')
        ) {
          return refuse('settlement_unconfirmed', 'settlement')
        }
        return { success: true, text: JSON.stringify(result.data.lifecycle) }
      } catch {
        return refuse(refusal, stage)
      }
    }
  }
}
