import {
  agentSessionLeaseAdmitsWriter,
  agentSessionLeaseMayBeHeld,
  agentSessionLeaseOwnerVerdict
} from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import type { ConnectorWorkflowOwner } from '../../shared/pegolotti-connector-workflow'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { DispatchContextRow } from '../runtime/orchestration/db/orchestration-records'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import { resolveStructuredWorkerAuthority } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveStructuredWorkerForDispatch } from '../runtime/rpc/methods/orchestration/structured-workers/orchestration-structured-worker-lifecycle'
import { inspectSessionWorker } from '../runtime/rpc/methods/orchestration/worker/observation/session-worker-observation'
import type { PegolottiMaintenanceCoordinator } from './maintenance-coordinator'
import { connectorWorkflowDigest } from './connector-workflow-plan'
import {
  readConnectorLegacyDraft,
  type ConnectorLegacyDraft
} from './connector-workflow-legacy-draft'
import type { ConnectorRecoveryEvidence } from './connector-workflow-recovery-policy'

export type ConnectorRecoveryWorker = ConnectorRecoveryEvidence & {
  owner?: ConnectorWorkflowOwner
  waitReason?: 'coordinator'
  current?: () => boolean
  legacyDraft?: () => Promise<ConnectorLegacyDraft | undefined>
}

const EXIT_GRACE_MS = 2 * 60_000

export async function observeConnectorRecoveryWorker(input: {
  runtime: OrcaRuntimeService
  coordinator: PegolottiMaintenanceCoordinator
  dispatch: DispatchContextRow
  origin: string
  assertCurrent: () => void
}): Promise<ConnectorRecoveryWorker> {
  const { runtime, coordinator, dispatch, assertCurrent } = input
  const db = runtime.getOrchestrationDb()
  const worker = db.getWorkerDispatch(dispatch.id)
  const unknown: ConnectorRecoveryWorker = { state: 'unknown', key: dispatch.id }
  const finished =
    ['completed', 'failed'].includes(dispatch.status) &&
    ['failed', 'stopped', 'abandoned', 'succeeded'].includes(worker?.state ?? '')
  // The database alone proves an attempt is over once its session left the host.
  const gone: ConnectorRecoveryWorker = finished ? { state: 'settled', key: dispatch.id } : unknown
  const identity = resolveStructuredWorkerForDispatch(db, dispatch.id)
  if (
    !identity ||
    worker?.agent_terminal_handle !== identity.handle ||
    identity.worktreeId !== coordinator.workspaceId ||
    dispatch.assignee_orca_session_id !== identity.sessionId
  ) {
    return identity ? unknown : gone
  }
  const observation = await inspectSessionWorker(runtime, db, dispatch.id, identity.handle)
  assertCurrent()
  const host = getStructuredAgentSessionHost()
  const authority = resolveStructuredWorkerAuthority(identity.handle, db)
  const sessionId = authority?.running.sessionId ?? identity.sessionId
  const record = host?.deps.store.getRecord(sessionId)
  if (host && !record) {
    return gone
  }
  if (
    !host ||
    !record ||
    record.provider !== 'codex' ||
    !isNativeLocalLocation(record.location) ||
    record.location.workspaceKind !== 'folder' ||
    record.location.workspaceId !== coordinator.workspaceId ||
    record.lease.claimStatus === 'conflicted' ||
    record.lease.unreconciled ||
    !observation?.exact
  ) {
    return unknown
  }
  const owner = { dispatchId: dispatch.id, sessionId, fence: record.lease.runtimeFence }
  const work = await host.currentWorkAtRest(sessionId)
  assertCurrent()
  const latestRecord = host.deps.store.getRecord(sessionId)
  if (
    host !== getStructuredAgentSessionHost() ||
    latestRecord?.lease.runtimeFence !== owner.fence ||
    latestRecord.lease.claimStatus !== record.lease.claimStatus ||
    latestRecord.lastTurn?.at !== record.lastTurn?.at ||
    latestRecord.lastTurn?.state !== record.lastTurn?.state ||
    db.getWorkerDispatch(dispatch.id)?.state !== worker.state
  ) {
    return unknown
  }
  const current = () => {
    const saved = host.deps.store.getRecord(sessionId)
    return (
      host === getStructuredAgentSessionHost() &&
      saved?.lease.runtimeFence === owner.fence &&
      saved.lease.claimStatus === latestRecord.lease.claimStatus &&
      !saved.lease.unreconciled &&
      saved.sleptAt === latestRecord.sleptAt &&
      saved.lastTurn?.at === latestRecord.lastTurn?.at &&
      saved.lastTurn?.state === latestRecord.lastTurn?.state &&
      db.getWorkerDispatch(dispatch.id)?.state === worker.state
    )
  }
  const latest = work?.publishedLatestTurn(null)
  const key = connectorWorkflowDigest({
    owner,
    turn: latest?.itemId ?? null,
    state: latest?.turn.state ?? record.lastTurn?.state ?? null,
    outcome: latest?.turn.outcome ?? record.lastTurn?.outcome ?? null
  })
  if (
    latestRecord.sleptAt ||
    latest?.turn.outcome === 'cancellation' ||
    latestRecord.lastTurn?.outcome === 'cancellation'
  ) {
    return { state: 'waiting-user', key, owner, current }
  }
  if (db.awaitsAnswerToLatestQuestion(dispatch.id)) {
    return { state: 'waiting-user', waitReason: 'coordinator', key, owner, current }
  }
  if (work?.working() || work?.owesAnySend()) {
    return { state: 'working', key, owner, current }
  }
  if (work?.hasActionablePrompt()) {
    return { state: 'waiting-user', key, owner, current }
  }
  const completedAt = Date.parse(exposeUtcTimestamp(dispatch.completed_at) ?? '')
  if (finished && observation.status !== 'exited' && Date.now() - completedAt < EXIT_GRACE_MS) {
    // Waited on without an owner, so the attempt that just ended is never recorded as running.
    return { state: 'working', key, current }
  }
  if (finished && observation.status === 'exited') {
    return {
      state: 'settled',
      key,
      owner,
      current,
      legacyDraft: () =>
        readConnectorLegacyDraft({
          sessionId,
          origin: input.origin,
          startedAt: Date.parse(exposeUtcTimestamp(dispatch.created_at) ?? ''),
          completedAt: Date.parse(exposeUtcTimestamp(dispatch.completed_at) ?? ''),
          history: (request) => host.history(request),
          assertCurrent: () => {
            assertCurrent()
            if (!current()) {
              throw new Error('connector-workflow-worker-changed')
            }
          }
        })
    }
  }
  if (
    worker.state === 'ready' &&
    dispatch.status === 'dispatched' &&
    authority &&
    observation.addressable === true &&
    (agentSessionLeaseAdmitsWriter(record.lease) ||
      (observation.status === 'exited' &&
        !agentSessionLeaseMayBeHeld(record.lease) &&
        agentSessionLeaseOwnerVerdict(record.lease) === 'exited')) &&
    work?.allowsObservation() &&
    latest?.turn.state !== 'unverifiable'
  ) {
    return { state: 'idle', key, owner, current }
  }
  return { ...unknown, owner, current }
}
