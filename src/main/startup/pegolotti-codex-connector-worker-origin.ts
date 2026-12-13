import { agentSessionLeaseAdmitsWriter } from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import type { CodexStructuredDynamicToolOrigin } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { currentRunCoordinatorOrcaSessionId } from '../runtime/orchestration/db/runs/run-coordinator-orca-session'
import { resolveStructuredWorkerIdentityForSession } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { readPegolottiCoordinatorSnapshot } from './pegolotti-connector-coordinator-snapshot'
import { mainProcessState as state } from './main-process-state'
import { maintenanceWorkspaceKind } from '../pegolotti/maintenance-coordinator'
import { isPegolottiConnectorRequestCancelled } from '../pegolotti/connector-request-cancellation'
import { readConnectorWorkerRequest } from '../pegolotti/connector-worker-request'
import { pegolottiConnectorIdForOrigin } from '../pegolotti/connector-activation-record'
import { easyCmdActivationKey } from '../pegolotti/connector-easycmd-activation'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'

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
  const snapshot = await readPegolottiCoordinatorSnapshot(runtime, profile.profile.id, getLogs(), {
    origin: request.origin,
    taskId: request.taskId
  })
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
