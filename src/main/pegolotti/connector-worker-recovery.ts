import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { inspectSessionWorker } from '../runtime/rpc/methods/orchestration/worker/observation/session-worker-observation'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { resolveStructuredWorkerAuthority } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import type { PegolottiMaintenanceCoordinator } from './maintenance-coordinator'
import { updateConnectorWorkerDiscovery } from './connector-worker-discovery'

type ConnectorWorkerWork = NonNullable<
  Awaited<
    ReturnType<NonNullable<ReturnType<typeof getStructuredAgentSessionHost>>['currentWorkAtRest']>
  >
>

function connectorWorkerTurnKey(sessionId: string, work: ConnectorWorkerWork | null): string {
  const latest = work?.publishedLatestTurn(null)
  return `${sessionId}:${latest?.itemId ?? 'no-turn'}:${latest?.turn.state ?? 'idle'}`
}

/** Changes once the worker takes a new turn, so a resume is sent once per turn it ended on. */
export async function readConnectorWorkerTurnKey(
  runtime: OrcaRuntimeService,
  dispatchId: string
): Promise<string> {
  const db = runtime.getOrchestrationDb()
  const handle = db.getWorkerDispatch(dispatchId)?.agent_terminal_handle
  const authority = handle ? resolveStructuredWorkerAuthority(handle, db) : null
  const host = getStructuredAgentSessionHost()
  if (!authority || !host) {
    return 'no-session'
  }
  const { sessionId } = authority.running
  return connectorWorkerTurnKey(sessionId, await host.currentWorkAtRest(sessionId))
}

export async function recoverConnectorWorkerPreparation(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  taskId: string,
  dispatchId: string,
  instructions: string,
  assertCurrent: () => void
): Promise<void> {
  assertCurrent()
  const db = runtime.getOrchestrationDb()
  const worker = db.getWorkerDispatch(dispatchId)
  const dispatch = db.getDispatchContext(taskId)
  const task = db.getTask(taskId, coordinator.runId)
  if (
    coordinator.connectorMode !== 'native' ||
    !task ||
    task.status !== 'dispatched' ||
    dispatch?.id !== dispatchId ||
    dispatch.status !== 'dispatched' ||
    dispatch.creator_orca_session_id !== coordinator.sessionId ||
    dispatch.creator_dispatch_id ||
    dispatch.capability_revoked_at ||
    db.getFederatedDispatch(dispatchId) ||
    worker?.state !== 'ready' ||
    !worker.agent_terminal_handle
  ) {
    throw new Error('La tâche du connecteur ne peut pas être reprise.')
  }
  const observation = await inspectSessionWorker(
    runtime,
    db,
    dispatchId,
    worker.agent_terminal_handle
  )
  assertCurrent()
  if (!observation?.exact || observation.addressable !== true) {
    throw new Error('La conversation du connecteur ne peut pas être vérifiée.')
  }
  const authority = resolveStructuredWorkerAuthority(worker.agent_terminal_handle, db)
  const host = getStructuredAgentSessionHost()
  if (!authority || !host) {
    throw new Error('La conversation du connecteur ne peut pas être vérifiée.')
  }
  const sessionId = authority.running.sessionId
  const work = await host.currentWorkAtRest(sessionId)
  assertCurrent()
  if (!work) {
    throw new Error('Le travail du connecteur ne peut pas être vérifié.')
  }
  if (work.working() || work.hasActionablePrompt()) {
    return
  }
  await updateConnectorWorkerDiscovery(
    runtime,
    coordinator,
    task,
    dispatchId,
    assertCurrent,
    instructions,
    'preparation',
    connectorWorkerTurnKey(sessionId, work)
  )
}
