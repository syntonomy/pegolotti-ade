import {
  sessionWorkerIsRunning,
  type OrchestrationSessionWorker
} from '../../shared/orchestration-session-workers'
import type {
  PegolottiOrchestratedWork,
  PegolottiOrchestratedRole
} from '../../shared/pegolotti-orchestrated-work'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { currentRunCoordinatorOrcaSessionId } from '../runtime/orchestration/db/runs/run-coordinator-orca-session'
import {
  readPegolottiConnectorRepairTask,
  readPegolottiConnectorTaskRequest
} from './connector-onboarding'
import {
  pegolottiIncidentIdForTask,
  type PegolottiMaintenanceCoordinator
} from './incident-orchestration'
import type { PegolottiLogStore } from './pegolotti-logs'

type WorkContext = {
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>
  coordinator: PegolottiMaintenanceCoordinator
  profileId: string
  canReadMaintenance: boolean
  logs: {
    get: (
      id: string
    ) => ReturnType<PegolottiLogStore['get']> | Promise<ReturnType<PegolottiLogStore['get']>>
  }
}

export function samePegolottiCoordinator(
  left: PegolottiMaintenanceCoordinator,
  right: PegolottiMaintenanceCoordinator | null | undefined
): boolean {
  return (
    left.runId === right?.runId &&
    left.sessionId === right.sessionId &&
    left.workspaceId === right.workspaceId &&
    left.connectorMode === right.connectorMode
  )
}

function workerState(worker: OrchestrationSessionWorker): PegolottiOrchestratedWork['state'] {
  if (worker.state !== 'working' || worker.liveness !== 'live') {
    return 'unverified'
  }
  if (worker.pendingQuestion) {
    return 'awaiting-answer'
  }
  switch (worker.activity) {
    case 'working':
    case 'waiting':
    case 'blocked':
      return worker.activity
    case 'done':
    case 'unknown':
    case undefined:
      return 'live'
  }
}

function workerConversation(worker: OrchestrationSessionWorker, nativeConnector: boolean) {
  if (!worker.chatSessionId || !worker.worktreeId) {
    return null
  }
  const record = getStructuredAgentSessionHost()?.deps.store.getRecord(worker.chatSessionId)
  if (
    record?.provider !== 'codex' ||
    record.sessionId !== worker.chatSessionId ||
    !isNativeLocalLocation(record.location) ||
    record.location.workspaceKind !== (nativeConnector ? 'folder' : 'git-worktree') ||
    record.location.workspaceId !== worker.worktreeId
  ) {
    return null
  }
  return { sessionId: worker.chatSessionId, worktreeId: worker.worktreeId }
}

export async function projectPegolottiOrchestratedWork(
  context: WorkContext,
  worker: OrchestrationSessionWorker
): Promise<PegolottiOrchestratedWork | null> {
  const { runtime, coordinator, logs, profileId, canReadMaintenance } = context
  if (
    worker.runId !== coordinator.runId ||
    worker.host !== 'local' ||
    !sessionWorkerIsRunning(worker)
  ) {
    return null
  }
  const db = runtime.getOrchestrationDb()
  const run = db.getRun(coordinator.runId)
  const dispatch = db.getDispatchContext(worker.taskId)
  const task = db.getTask(worker.taskId, worker.runId)
  if (
    !run ||
    currentRunCoordinatorOrcaSessionId(run) !== coordinator.sessionId ||
    task?.status !== 'dispatched' ||
    dispatch?.id !== worker.dispatchId ||
    (dispatch.status !== 'pending' && dispatch.status !== 'dispatched') ||
    dispatch.run_id !== worker.runId ||
    dispatch.task_id !== worker.taskId ||
    dispatch.creator_orca_session_id !== coordinator.sessionId
  ) {
    return null
  }
  const request = readPegolottiConnectorTaskRequest(runtime, worker.taskId)
  const role: PegolottiOrchestratedRole = request ? 'connectors' : 'developer'
  const result = {
    role,
    profileId,
    runId: worker.runId,
    taskId: worker.taskId,
    dispatchId: worker.dispatchId,
    state: workerState(worker),
    ...(Number.isFinite(worker.startedAt) &&
      worker.startedAt > 0 && { observedAt: worker.startedAt }),
    conversation: workerConversation(worker, coordinator.connectorMode === 'native')
  }
  if (request && !request.repair) {
    return {
      ...result,
      task: {
        kind: 'connector-request',
        card: {
          kind: 'connector-request',
          profileId,
          name: request.name,
          agent: worker.liveness === 'live' ? 'started' : 'waiting',
          task: { runId: worker.runId, taskId: worker.taskId, status: task.status }
        }
      }
    }
  }
  if (
    !canReadMaintenance &&
    !(request?.repair && coordinator.connectorMode === 'native') &&
    !request?.repair?.diagnosis
  ) {
    return null
  }
  const incidentId = request?.repair?.incidentId ?? pegolottiIncidentIdForTask(task)
  const incident = incidentId ? await logs.get(incidentId) : null
  if (
    !incident ||
    incident.category !== 'incident' ||
    (request?.repair &&
      readPegolottiConnectorRepairTask(
        runtime,
        coordinator,
        incident,
        request.repair.diagnosis ? request.repair.replacesDispatchId : undefined
      )?.taskId !== task.id)
  ) {
    return null
  }
  const { metroInvoiceShape: _shape, ...log } = incident
  return {
    ...result,
    task: {
      kind: 'incident',
      log: {
        ...log,
        task: {
          runId: worker.runId,
          taskId: task.id,
          dispatchId: worker.dispatchId,
          role,
          status: task.status
        }
      }
    }
  }
}
