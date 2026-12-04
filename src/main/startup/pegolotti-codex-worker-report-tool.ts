import { createHash } from 'node:crypto'
import { z } from 'zod'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../shared/orchestration/orchestration-runtime-capabilities'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { currentPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveOrcaSessionParty } from '../runtime/orchestration/addressing/orchestration-party'
import { findCallerWorkerDispatches } from '../runtime/orchestration/db/runs/worker-run-binding'
import { dispatchReportMailbox } from '../runtime/orchestration/workers/reports/dispatch-report-mailbox'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { guardOrchestrationWorkerDoneMutation } from '../runtime/rpc/methods/orchestration/access/orchestration-method-access'
import { ORCHESTRATION_SEND_METHODS } from '../runtime/rpc/methods/orchestration/messaging/send-methods'
import { readActingSessionRecord } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'

const input = z.strictObject({
  outcome: z.enum(['succeeded', 'failed']),
  report: z.string().trim().min(1).max(16000)
})
const settlement = z.object({
  lifecycle: z.object({
    action: z.enum(['completed', 'failed']),
    taskId: z.string(),
    dispatchId: z.string()
  })
})
const descriptor = {
  name: 'worker_done',
  description:
    'Rapporte explicitement la fin de la tâche qui t’a été confiée et son résultat vérifié. Utilise outcome=succeeded si elle est accomplie, failed si elle ne peut pas aboutir, puis report pour les faits, limites et données manquantes. Cet outil natif transmet le rapport au responsable et termine cette tâche ; aucune commande shell ni identifiant ne sont nécessaires. Ne conclus pas les autres tâches ou demandes encore en cours.',
  inputSchema: z.toJSONSchema(input)
}
const refuse = () => ({
  success: false,
  text: 'Cette tâche ou son autorisation a changé. Aucun résultat de fin confirmé.'
})

export function pegolottiCodexWorkerReportTool(
  runtime: OrcaRuntimeService
): CodexStructuredDynamicToolResolver {
  return (origin) => {
    const bot = botOfHomeWorkspace(runtime.bots.list(), origin.workspaceId)
    if (
      !bot?.pegolottiManagedRole ||
      bot.agent !== 'codex' ||
      bot.hostId !== LOCAL_EXECUTION_HOST_ID ||
      bot.paused
    ) {
      return undefined
    }
    const { id: botId, pegolottiManagedRole: role } = bot
    return {
      descriptor,
      async invoke(call) {
        const parsed = input.safeParse(call.arguments)
        const guards = currentPegolottiDatabaseAuthority()
        if (!parsed.success || guards.length === 0) {
          return refuse()
        }
        const assertAuthority = () => {
          call.signal.throwIfAborted()
          for (const guard of guards) {
            guard()
          }
          const current = botOfHomeWorkspace(runtime.bots.list(), origin.workspaceId)
          if (
            !runtime.bots.enabled() ||
            current?.id !== botId ||
            current.pegolottiManagedRole !== role ||
            current.agent !== 'codex' ||
            current.hostId !== LOCAL_EXECUTION_HOST_ID ||
            current.paused
          ) {
            throw new Error('Cet assistant ne peut plus rendre ce rapport.')
          }
        }
        try {
          assertAuthority()
          const { record, sessionId } = await readActingSessionRecord(
            runtime,
            origin.sessionId,
            'orchestration.send'
          )
          assertAuthority()
          if (
            record.location.workspaceId !== origin.workspaceId ||
            sessionId !== origin.sessionId
          ) {
            return refuse()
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
            if (
              !dispatch ||
              dispatch.contract_version !== ORCHESTRATION_CONTRACT_VERSION ||
              dispatch.assignee_orca_session_id !== caller.orcaSessionId
            ) {
              throw new Error('Aucune tâche déléguée unique ne peut être confirmée.')
            }
            const task = db.getTask(dispatch.task_id)
            if (!task || task.run_id !== dispatch.run_id || !db.getRun(dispatch.run_id)) {
              throw new Error('La tâche déléguée n’est plus disponible.')
            }
            return { dispatch, task }
          }
          const { dispatch, task } = ownDispatch()
          const methods = ORCHESTRATION_SEND_METHODS.map((method) =>
            guardOrchestrationWorkerDoneMutation(method, assertAuthority)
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
                  outcome: parsed.data.outcome
                })
              }
            },
            {
              signal: call.signal,
              beforeInvoke(admitted) {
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
          const result = response.ok ? settlement.safeParse(response.result) : null
          if (
            !result?.success ||
            result.data.lifecycle.taskId !== task.id ||
            result.data.lifecycle.dispatchId !== dispatch.id ||
            result.data.lifecycle.action !==
              (parsed.data.outcome === 'succeeded' ? 'completed' : 'failed')
          ) {
            return refuse()
          }
          return { success: true, text: JSON.stringify(result.data.lifecycle) }
        } catch {
          return refuse()
        }
      }
    }
  }
}
