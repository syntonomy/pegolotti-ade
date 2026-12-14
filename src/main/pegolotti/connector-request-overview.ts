import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import { redactString } from '../../shared/observability/redactor'
import type { PegolottiConnectorRequestsOverview } from '../../shared/pegolotti-connector-requests'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { AgentSessionRecordStore } from '../runtime/agent-session/records/agent-session-record-store'
import type { DispatchContextRow } from '../runtime/orchestration/db/orchestration-records'
import { currentRunCoordinatorOrcaSessionId } from '../runtime/orchestration/db/runs/run-coordinator-orca-session'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveStructuredWorkerForDispatch } from '../runtime/rpc/methods/orchestration/structured-workers/orchestration-structured-worker-lifecycle'
import { workerResultSummary } from '../runtime/rpc/methods/orchestration/worker/session-workers-method'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import { connectorRequestActions } from './connector-request-lifecycle'
import { readConnectorRepairResolution } from './connector-repair-resolution'
import { easyCmdActivationKey } from './connector-easycmd-activation'
import type { ConnectorProgressScope } from './connector-progress'
import type { PegolottiConnectorProgress } from '../../shared/pegolotti-connector-progress'
import type { ConnectorWorkflowSummary } from '../../shared/pegolotti-connector-workflow'
import {
  maintenanceWorkspaceKind,
  type PegolottiMaintenanceCoordinator
} from './maintenance-coordinator'

export async function readPegolottiConnectorRequests({
  runtime,
  profileId,
  coordinators,
  records,
  readReceipt,
  readProgress,
  readWorkflow,
  assertCurrent
}: {
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>
  profileId: string
  coordinators: readonly PegolottiMaintenanceCoordinator[]
  records: Pick<AgentSessionRecordStore, 'getRecord'>
  readReceipt: (
    dispatchId: string
  ) => PegolottiConnectorReceipt | null | Promise<PegolottiConnectorReceipt | null>
  readProgress?: (
    scope: ConnectorProgressScope,
    allowRead: boolean
  ) => Promise<PegolottiConnectorProgress>
  readWorkflow?: (
    taskId: string,
    origin: string,
    dispatchId: string | null,
    receipt: PegolottiConnectorReceipt | null
  ) => Promise<ConnectorWorkflowSummary | null>
  assertCurrent: () => void
}): Promise<PegolottiConnectorRequestsOverview> {
  assertCurrent()
  const db = runtime.getOrchestrationDb()
  const owned = coordinators.filter((coordinator) => {
    const record = records.getRecord(coordinator.sessionId)
    const run = db.getRun(coordinator.runId)
    return (
      record?.provider === 'codex' &&
      isNativeLocalLocation(record.location) &&
      record.location.workspaceId === coordinator.workspaceId &&
      record.location.workspaceKind === maintenanceWorkspaceKind(coordinator) &&
      run &&
      currentRunCoordinatorOrcaSessionId(run) === coordinator.sessionId
    )
  })
  const tasks = owned
    .flatMap((coordinator) =>
      db.listTasks({ runId: coordinator.runId }).flatMap((task) => {
        const request = readPegolottiConnectorTaskRequest(runtime, task.id)
        return request && !request.repair?.diagnosis && request.runId === coordinator.runId
          ? [{ task, coordinator }]
          : []
      })
    )
    .toSorted((left, right) => left.task.created_at.localeCompare(right.task.created_at))
    .toReversed()
  const unique = [...new Map(tasks.map((entry) => [entry.task.id, entry])).values()]
  let progressReads = 0
  let workflowReads = 0
  const requests = await Promise.all(
    unique.slice(0, 500).map(async ({ task, coordinator }) => {
      const attempted = db.getDispatchContext(task.id)
      const belongs = (dispatch: DispatchContextRow | undefined): dispatch is DispatchContextRow =>
        Boolean(
          dispatch &&
          dispatch.run_id === coordinator.runId &&
          dispatch.task_id === task.id &&
          dispatch.creator_orca_session_id === coordinator.sessionId
        )
      const receipt =
        (belongs(attempted) ? await readReceipt(attempted.id) : null) ??
        (await readReceipt(easyCmdActivationKey(task.id)))
      assertCurrent()
      const currentTask = db.getTask(task.id, coordinator.runId)
      const request = readPegolottiConnectorTaskRequest(runtime, task.id)
      if (
        !currentTask ||
        !request ||
        request.repair?.diagnosis ||
        request.runId !== coordinator.runId
      ) {
        return []
      }
      const latest = db.getDispatchContext(task.id)
      const dispatch = belongs(latest) ? latest : undefined
      const currentReceipt = dispatch?.id === attempted?.id ? receipt : null
      const structured = dispatch ? resolveStructuredWorkerForDispatch(db, dispatch.id) : null
      const sessionId = structured?.sessionId ?? dispatch?.assignee_orca_session_id
      const record = sessionId ? records.getRecord(sessionId) : null
      const workspaceId = structured?.worktreeId ?? coordinator.workspaceId
      const conversation =
        record?.provider === 'codex' &&
        isNativeLocalLocation(record.location) &&
        record.location.workspaceId === workspaceId &&
        record.location.workspaceKind === maintenanceWorkspaceKind(coordinator)
          ? { sessionId: record.sessionId, worktreeId: workspaceId }
          : undefined
      const observedAt = Date.parse(
        exposeUtcTimestamp(
          dispatch?.completed_at ??
            dispatch?.dispatched_at ??
            dispatch?.created_at ??
            currentTask.completed_at ??
            currentTask.created_at
        ) ?? ''
      )
      const failed = currentTask.status === 'failed' || currentTask.status === 'blocked'
      const actions = connectorRequestActions(runtime, currentTask, dispatch, currentReceipt)
      // A repair closed with nothing left to repair keeps no failure or workflow steps to finish.
      const resolved = Boolean(readConnectorRepairResolution(currentTask.result))
      const startedAt = Date.parse(exposeUtcTimestamp(dispatch?.created_at ?? null) ?? '')
      const progress = await readProgress?.(
        {
          profileId,
          taskId: task.id,
          dispatchId: dispatch?.id ?? null,
          sessionId: conversation?.sessionId,
          ...(Number.isFinite(startedAt) && { startedAt }),
          state: actions.state,
          activationPending: actions.activationPending,
          receipt: resolved ? null : currentReceipt
        },
        Boolean(conversation && dispatch && progressReads++ < 8)
      )
      const workflow =
        !resolved && workflowReads++ < 32
          ? await readWorkflow?.(task.id, request.origin, dispatch?.id ?? null, currentReceipt)
          : null
      assertCurrent()
      if (db.getDispatchContext(task.id)?.id !== dispatch?.id) {
        return []
      }
      const summary = failed && currentTask.result ? workerResultSummary(currentTask.result) : null
      const failure =
        actions.state === 'cancelled' || resolved
          ? undefined
          : currentReceipt?.status === 'rejected'
            ? currentReceipt.reason
            : failed
              ? summary
                ? redactString(summary).slice(0, 1000)
                : 'worker-failed'
              : undefined
      return [
        {
          ...actions,
          canRetry:
            actions.canRetry ||
            Boolean(
              workflow?.recovery?.state === 'blocked' &&
              coordinator.connectorMode === 'native' &&
              currentTask.status === 'dispatched' &&
              currentReceipt?.status !== 'activated' &&
              actions.state !== 'cancelled'
            ),
          origin: request.origin,
          portal: request.portal,
          supplierId: pegolottiConnectorIdForOrigin(request.origin),
          ...(request.repair && { repair: true as const }),
          target: {
            profileId,
            runId: request.runId,
            taskId: request.taskId,
            dispatchId: dispatch?.id ?? null
          },
          card: {
            kind: 'connector-request' as const,
            profileId,
            name: request.name,
            agent: dispatch?.status === 'dispatched' ? ('started' as const) : ('waiting' as const),
            task: { runId: request.runId, taskId: request.taskId, status: request.status }
          },
          ...(Number.isFinite(observedAt) && { observedAt }),
          ...(conversation && { conversation }),
          ...(failure && { failure }),
          ...(progress && { progress }),
          ...(workflow && { workflow })
        }
      ]
    })
  )
  assertCurrent()
  return { profileId, requests: requests.flat(), ...(unique.length > 500 && { truncated: true }) }
}
