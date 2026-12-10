import { agentSessionLeaseMayBeHeld } from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { currentRunCoordinatorOrcaSessionId } from '../runtime/orchestration/db/runs/run-coordinator-orca-session'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import { isPegolottiConnectorRequestCancelled } from './connector-request-cancellation'
import { latestConnectorWorkflowRequests } from './connector-workflow-recovery'
import type { PegolottiMaintenanceCoordinator } from './maintenance-coordinator'

export async function resumeInterruptedConnectorCoordinator(input: {
  runtime: OrcaRuntimeService
  coordinator: PegolottiMaintenanceCoordinator
  dispatchId: string
  assertCurrent: () => void
}): Promise<boolean> {
  const { runtime, coordinator, dispatchId, assertCurrent } = input
  const db = runtime.getOrchestrationDb()
  const host = getStructuredAgentSessionHost()
  const dispatch = db.getDispatchContextById(dispatchId)
  const request = dispatch && readPegolottiConnectorTaskRequest(runtime, dispatch.task_id)
  const latestQuestion = () => {
    const row = db.db
      .prepare(
        `SELECT q.message_id FROM question_threads q JOIN messages m ON m.id = q.message_id
         WHERE q.dispatch_id = ? AND q.status = 'pending' ORDER BY m.sequence DESC LIMIT 1`
      )
      .get(dispatchId)
    return typeof row?.message_id === 'string' ? row.message_id : null
  }
  const questionId = latestQuestion()
  const current = () => {
    assertCurrent()
    const task = dispatch && db.getTask(dispatch.task_id, coordinator.runId)
    const run = db.getRun(coordinator.runId)
    return Boolean(
      host &&
      host === getStructuredAgentSessionHost() &&
      coordinator.connectorMode === 'native' &&
      dispatch &&
      request &&
      !request.repair?.diagnosis &&
      request.runId === coordinator.runId &&
      dispatch.run_id === coordinator.runId &&
      dispatch.creator_orca_session_id === coordinator.sessionId &&
      !dispatch.creator_dispatch_id &&
      !db.getFederatedDispatch(dispatchId) &&
      task &&
      !isPegolottiConnectorRequestCancelled(task) &&
      run &&
      currentRunCoordinatorOrcaSessionId(run) === coordinator.sessionId &&
      db.getDispatchContext(task.id)?.id === dispatchId &&
      latestConnectorWorkflowRequests(runtime, [coordinator]).get(request.origin)?.task.id ===
        task.id &&
      questionId &&
      latestQuestion() === questionId &&
      db.awaitsAnswerToLatestQuestion(dispatchId)
    )
  }
  const recordForCoordinator = () => {
    const record = host?.deps.store.getRecord(coordinator.sessionId)
    return record?.provider === 'codex' &&
      isNativeLocalLocation(record.location) &&
      record.location.workspaceKind === 'folder' &&
      record.location.workspaceId === coordinator.workspaceId &&
      !record.sleptAt
      ? record
      : null
  }
  try {
    if (!current() || !host || !recordForCoordinator()) {
      return false
    }
    const work = await host.currentWorkAtRest(coordinator.sessionId)
    const record = recordForCoordinator()
    if (
      !current() ||
      !record ||
      agentSessionLeaseMayBeHeld(record.lease) ||
      !work?.allowsObservation() ||
      work.working() ||
      work.owesAnySend() ||
      work.hasActionablePrompt()
    ) {
      return false
    }
    const session = await host.conversation(coordinator.sessionId)
    const pauses = await session.journal.queuedMessages.pauses()
    const cut = await session.journal.reads.orcaStopCut()
    const freshWork = await host.currentWorkAtRest(coordinator.sessionId)
    const freshRecord = recordForCoordinator()
    if (
      !current() ||
      !cut ||
      !['quit', 'update'].includes(cut.cause) ||
      pauses.some((pause) => pause.reason !== 'restarted') ||
      !freshRecord ||
      freshRecord.lease.runtimeFence !== record.lease.runtimeFence ||
      agentSessionLeaseMayBeHeld(freshRecord.lease) ||
      !freshWork?.allowsObservation() ||
      freshWork.working() ||
      freshWork.owesAnySend() ||
      freshWork.hasActionablePrompt()
    ) {
      return false
    }
    const outcome = await host.restartResume.continueInterrupted(
      coordinator.sessionId,
      cut.turnItemId,
      async () => {
        if (!current() || !recordForCoordinator()) {
          throw new Error('connector-workflow-coordinator-changed')
        }
        const held = (await session.journal.queuedMessages.pauses()).some(
          (pause) => pause.reason !== 'restarted'
        )
        if (!current() || !recordForCoordinator() || held) {
          throw new Error('connector-workflow-coordinator-changed')
        }
      }
    )
    return outcome.outcome === 'continued'
  } catch {
    return false
  }
}
