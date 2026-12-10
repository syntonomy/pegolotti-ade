import { agentSessionLeaseAdmitsWriter } from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import type { CodexStructuredDynamicToolOrigin } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { currentRunCoordinatorOrcaSessionId } from '../runtime/orchestration/db/runs/run-coordinator-orca-session'
import { resolveStructuredWorkerIdentityForSession } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { readPegolottiCoordinatorSnapshot } from './pegolotti-connector-coordinator-snapshot'
import { mainProcessState as state } from './main-process-state'
import { maintenanceWorkspaceKind } from '../pegolotti/maintenance-coordinator'
import { isPegolottiConnectorRequestCancelled } from '../pegolotti/connector-request-cancellation'
import type { StructuredWorkerIdentity } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import type { DispatchContextRow, TaskRow } from '../runtime/orchestration/db/orchestration-records'
import { pegolottiConnectorIdForOrigin } from '../pegolotti/connector-activation-record'
import { easyCmdActivationKey } from '../pegolotti/connector-easycmd-activation'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'

function historicalWorkerFailure(dispatch: DispatchContextRow, task: TaskRow): boolean {
  if (
    dispatch.status !== 'failed' ||
    task.status !== 'failed' ||
    !dispatch.completed_at ||
    !task.completed_at ||
    dispatch.termination_reason !== null ||
    !task.result ||
    dispatch.last_failure !== task.result
  ) {
    return false
  }
  try {
    const report: unknown = JSON.parse(task.result)
    return (
      report !== null &&
      typeof report === 'object' &&
      'provenance' in report &&
      report.provenance === 'worker_report' &&
      'outcome' in report &&
      report.outcome === 'failed' &&
      'reportedBy' in report &&
      report.reportedBy === dispatch.assignee_handle
    )
  } catch {
    return false
  }
}

function readConnectorWorkerRequest(
  runtime: OrcaRuntimeService,
  identity: StructuredWorkerIdentity,
  allowCompleted: boolean
) {
  const db = runtime.getOrchestrationDb()
  const head =
    db.getActiveDispatchForIdentity(identity.handle, identity.paneKey) ??
    (allowCompleted
      ? db.getLatestDispatchForTerminal(identity.handle, identity.paneKey)
      : undefined)
  const seen = new Set<string>()
  let crossedFailedFollowUp = false
  for (let dispatch = head; head && dispatch && seen.size < 16;) {
    if (
      seen.has(dispatch.id) ||
      dispatch.creator_dispatch_id ||
      dispatch.run_id !== head.run_id ||
      dispatch.creator_orca_session_id !== head.creator_orca_session_id ||
      dispatch.assignee_orca_session_id !== identity.sessionId ||
      dispatch.assignee_handle !== head.assignee_handle ||
      dispatch.assignee_pane_key !== head.assignee_pane_key ||
      dispatch.process_incarnation !== head.process_incarnation
    ) {
      return
    }
    seen.add(dispatch.id)
    const request = readPegolottiConnectorTaskRequest(runtime, dispatch.task_id)
    if (request) {
      if (
        crossedFailedFollowUp &&
        (request.status !== 'completed' || dispatch.status !== 'completed')
      ) {
        return
      }
      return dispatch.id === head.id || request.status === 'completed'
        ? { head, dispatch, request, crossedFailedFollowUp }
        : undefined
    }
    const task = db.getTask(dispatch.task_id, dispatch.run_id)
    const failedFollowUp =
      dispatch.id !== head.id &&
      head.status === 'dispatched' &&
      !head.capability_revoked_at &&
      task !== undefined &&
      historicalWorkerFailure(dispatch, task)
    if (
      !allowCompleted ||
      !dispatch.follow_up_of_dispatch_id ||
      !task ||
      isPegolottiConnectorRequestCancelled(task) ||
      !(
        (task.status === 'dispatched' &&
          ['pending', 'dispatched'].includes(dispatch.status) &&
          !dispatch.capability_revoked_at) ||
        (task.status === 'completed' && dispatch.status === 'completed') ||
        failedFollowUp
      )
    ) {
      return
    }
    crossedFailedFollowUp ||= failedFollowUp
    dispatch = db.getDispatchContextById(dispatch.follow_up_of_dispatch_id)
  }
  return undefined
}

export async function pegolottiCodexConnectorWorkerOrigin(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore,
  origin: CodexStructuredDynamicToolOrigin,
  options: { allowLegacy?: boolean; allowCompleted?: boolean } = {}
) {
  const profile = state.activeOrcaProfile
  const host = getStructuredAgentSessionHost()
  if (!profile || !host || state.runtime !== runtime) {
    return
  }
  const db = runtime.getOrchestrationDb()
  const identity = resolveStructuredWorkerIdentityForSession(origin.sessionId, db)
  const working =
    identity && readConnectorWorkerRequest(runtime, identity, options.allowCompleted === true)
  if (!identity || identity.worktreeId !== origin.workspaceId || !working) {
    return
  }
  const { dispatch, request, head, crossedFailedFollowUp } = working
  const snapshot = await readPegolottiCoordinatorSnapshot(runtime, profile.profile.id, getLogs())
  const coordinator = snapshot?.coordinators.find(
    (entry) =>
      entry.runId === request.runId &&
      entry.sessionId === dispatch.creator_orca_session_id &&
      (options.allowLegacy || entry.connectorMode === 'native')
  )
  if (!snapshot?.isCurrent() || !coordinator) {
    return
  }
  if (crossedFailedFollowUp) {
    const active = await pegolottiConnectorStoreForProfile(profile.profile.id).activeDelivery(
      pegolottiConnectorIdForOrigin(request.origin)
    )
    const owner =
      active?.manifest.version === 4 ? easyCmdActivationKey(request.taskId) : dispatch.id
    if (!snapshot.isCurrent() || active?.dispatchId !== owner) {
      return
    }
  }
  if (
    request.status === 'completed' &&
    (!options.allowCompleted || coordinator.connectorMode !== 'native')
  ) {
    return
  }
  const isCurrent = () => {
    const record = host.deps.store.getRecord(origin.sessionId)
    const current = db.getDispatchContext(request.taskId)
    const task = db.getTask(request.taskId, request.runId)
    const run = db.getRun(request.runId)
    const latest = options.allowCompleted
      ? readConnectorWorkerRequest(runtime, identity, true)
      : undefined
    return (
      state.runtime === runtime &&
      state.activeOrcaProfile === profile &&
      (!crossedFailedFollowUp || snapshot.isCurrent()) &&
      host === getStructuredAgentSessionHost() &&
      record?.provider === 'codex' &&
      isNativeLocalLocation(record.location) &&
      record.location.workspaceKind === maintenanceWorkspaceKind(coordinator) &&
      record.location.workspaceId === origin.workspaceId &&
      record.lease.runtimeFence === origin.fence &&
      agentSessionLeaseAdmitsWriter(record.lease) &&
      (!options.allowCompleted ||
        (latest?.head.id === head.id && latest.dispatch.id === dispatch.id)) &&
      current?.id === dispatch.id &&
      (!current.capability_revoked_at ||
        (task?.status === 'completed' && current.status === 'completed') ||
        (task?.status === 'failed' && current.status === 'failed')) &&
      current.assignee_orca_session_id === identity.sessionId &&
      current.creator_orca_session_id === coordinator.sessionId &&
      (task?.status === 'dispatched' ||
        task?.status === 'completed' ||
        task?.status === 'failed') &&
      !isPegolottiConnectorRequestCancelled(task) &&
      run !== undefined &&
      currentRunCoordinatorOrcaSessionId(run) === coordinator.sessionId
    )
  }
  return isCurrent()
    ? {
        profileId: profile.profile.id,
        request,
        dispatchId: dispatch.id,
        workerSessionId: identity.sessionId,
        isCurrent,
        isCoordinatorCurrent: snapshot.isCurrent
      }
    : undefined
}
