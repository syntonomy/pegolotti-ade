import { randomUUID } from 'node:crypto'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../shared/orchestration/orchestration-runtime-capabilities'
import { currentRunCoordinatorOrcaSessionId } from '../runtime/orchestration/db/runs/run-coordinator-orca-session'
import type { WorkerDispatchState } from '../runtime/orchestration/db/orchestration-records'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import {
  CONNECTOR_DISCOVERY_INSTRUCTIONS,
  CONNECTOR_PORTAL_TOOL_NAME,
  CONNECTOR_SIGNED_IN_INSTRUCTIONS,
  connectorDiscoveryInstructions
} from './connector-onboarding-worker'
import {
  requireMaintenanceChat,
  startPegolottiMaintenanceWorker,
  type PegolottiMaintenanceCoordinator
} from './incident-orchestration'

import { updateConnectorWorkerDiscovery } from './connector-worker-discovery'

type ConnectorOrchestration = ReturnType<OrcaRuntimeService['getOrchestrationDb']>
const nativeActivationMarker = 'activer=easycmd'

function requireConnectorWorkerStarted(state: WorkerDispatchState | null | undefined): void {
  if (state !== 'ready' && state !== 'succeeded') {
    throw new Error('Pegolotti n’a pas confirmé le démarrage de l’Agent Connecteurs.')
  }
}

function hasPortalLoginQuestion(
  db: ConnectorOrchestration,
  runId: string,
  dispatchId: string,
  status: 'pending' | 'closed'
): boolean {
  const latest = db.db
    .prepare(
      `SELECT m.body FROM question_threads q JOIN messages m ON m.id = q.message_id
       WHERE q.run_id = ? AND q.dispatch_id = ? AND q.status = ?
       ORDER BY m.sequence DESC LIMIT 1`
    )
    .get(runId, dispatchId, status)
  return (
    typeof latest?.body === 'string' &&
    /(?:portail|portal|\/login\b)/i.test(latest.body) &&
    /(?:connect|authentif|connexion|identif|sign.in|log.in)/i.test(latest.body)
  )
}

async function stopConnectorWorkerForResume(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  taskId: string,
  dispatchId: string,
  assertCurrent: () => void
): Promise<void> {
  const caller = await requireMaintenanceChat(runtime, coordinator)
  const [{ RpcDispatcher }, { ORCHESTRATION_WORKER_STOP_METHODS }] = await Promise.all([
    import('../runtime/rpc/dispatcher'),
    import('../runtime/rpc/methods/orchestration/worker/worker-stop')
  ])
  const db = runtime.getOrchestrationDb()
  const response = await new RpcDispatcher({
    runtime,
    methods: ORCHESTRATION_WORKER_STOP_METHODS
  }).dispatch(
    {
      id: randomUUID(),
      authToken: '',
      method: 'orchestration.workerStop',
      orchestrationRequestId: `pegolotti-portal-worker-stop-${dispatchId}`,
      orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
      orchestrationCompatibilityEvidence: { agentSessionId: caller.sessionId },
      params: { dispatch: dispatchId }
    },
    {
      beforeInvoke: (admitted) => {
        assertCurrent()
        const task = db.getTask(taskId, coordinator.runId)
        const dispatch = db.getDispatchContext(taskId)
        const staleObserver = task?.spec.includes(CONNECTOR_PORTAL_TOOL_NAME)
        const waitingForLogin =
          db.awaitsAnswerToLatestQuestion(dispatchId) &&
          hasPortalLoginQuestion(db, coordinator.runId, dispatchId, 'pending')
        if (
          !admitted ||
          admitted.kind === 'peer' ||
          admitted.sessionId !== coordinator.sessionId ||
          task?.status !== 'dispatched' ||
          task.spec.includes(nativeActivationMarker) ||
          dispatch?.id !== dispatchId ||
          dispatch.status !== 'dispatched' ||
          dispatch.run_id !== coordinator.runId ||
          dispatch.creator_orca_session_id !== coordinator.sessionId ||
          dispatch.creator_dispatch_id ||
          !dispatch.assignee_orca_session_id ||
          dispatch.capability_revoked_at ||
          db.getFederatedDispatch(dispatchId) ||
          (!staleObserver && !waitingForLogin) ||
          db.listHelperDispatchIds(dispatchId).length > 0
        ) {
          throw new Error('La tâche du connecteur a changé pendant la connexion.')
        }
      }
    }
  )
  if (!response.ok || db.getWorkerDispatch(dispatchId)?.state !== 'stopped') {
    throw new Error('Pegolotti n’a pas pu reprendre la demande de connecteur.')
  }
}

export async function resumePegolottiConnectorAfterLogin(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  taskId: string,
  isCurrent: () => boolean,
  build: string
): Promise<void> {
  const db = runtime.getOrchestrationDb()
  const assertCurrent = () => {
    const run = db.getRun(coordinator.runId)
    if (!isCurrent() || !run || currentRunCoordinatorOrcaSessionId(run) !== coordinator.sessionId) {
      throw new Error('La demande de connecteur a changé pendant la connexion.')
    }
  }
  assertCurrent()
  const request = readPegolottiConnectorTaskRequest(runtime, taskId)
  const task = db.getTask(taskId, coordinator.runId)
  if (!request || request.repair || !task) {
    throw new Error('La demande de connecteur est introuvable.')
  }
  const prior = db.getDispatchContext(taskId)
  if (
    prior &&
    (prior.run_id !== task.run_id || prior.creator_orca_session_id !== coordinator.sessionId)
  ) {
    throw new Error('La demande de connecteur appartient à une autre conversation.')
  }
  const specContainsPortalInstructions = task.spec.includes(CONNECTOR_PORTAL_TOOL_NAME)
  const currentPortalTool = task.spec.includes(nativeActivationMarker)
  // Existing Codex threads keep the dynamic tool schema advertised when they started.
  if (task.status === 'dispatched') {
    if (currentPortalTool) {
      requireConnectorWorkerStarted(prior && db.getWorkerDispatch(prior.id)?.state)
      if (prior) {
        await updateConnectorWorkerDiscovery(
          runtime,
          coordinator,
          task,
          prior.id,
          assertCurrent,
          connectorDiscoveryInstructions(coordinator.connectorMode === 'native', true)
        )
      }
      return
    }
    if (
      !prior?.assignee_orca_session_id ||
      db.getFederatedDispatch(prior.id) ||
      (!specContainsPortalInstructions &&
        !hasPortalLoginQuestion(db, task.run_id, prior.id, 'pending'))
    ) {
      throw new Error('La tâche en cours doit être vérifiée avant de reprendre le connecteur.')
    }
    await stopConnectorWorkerForResume(runtime, coordinator, taskId, prior.id, assertCurrent)
  }
  assertCurrent()
  const latest = db.getTask(taskId, task.run_id)
  const mayRetry =
    latest &&
    prior &&
    db.getDispatchContext(taskId)?.id === prior.id &&
    !db.getFederatedDispatch(prior.id) &&
    ((latest.status === 'failed' &&
      prior.status === 'failed' &&
      db.getWorkerDispatch(prior.id)?.state === 'failed') ||
      (latest.status === 'blocked' &&
        db.getWorkerDispatch(prior.id)?.state === 'stopped' &&
        ((!currentPortalTool && specContainsPortalInstructions) ||
          hasPortalLoginQuestion(db, task.run_id, prior.id, 'closed'))))
  if (latest?.status === 'completed') {
    return
  }
  if (!latest || (latest.status !== 'ready' && !mayRetry)) {
    throw new Error('La tâche du connecteur n’est pas prête à reprendre.')
  }
  const instructions =
    coordinator.connectorMode === 'native'
      ? connectorDiscoveryInstructions(true, !specContainsPortalInstructions)
      : specContainsPortalInstructions
        ? CONNECTOR_DISCOVERY_INSTRUCTIONS
        : CONNECTOR_SIGNED_IN_INSTRUCTIONS
  if (!latest.spec.includes(instructions)) {
    db.db
      .prepare('UPDATE tasks SET spec = ? WHERE id = ? AND run_id = ? AND status = ? AND spec = ?')
      .run(`${latest.spec}\n\n${instructions}`, taskId, task.run_id, latest.status, latest.spec)
  }
  const support = () =>
    runtime.getStructuredAgentSessionCreateSupport(`id:${coordinator.workspaceId}`, 'codex', {
      requireInstalledChatProgram: true
    })
  let agent = await support()
  if (!agent.supported && agent.reason === 'chat-program') {
    const { ensureManagedAgentRuntime } =
      await import('../runtime/rpc/methods/host-management/managed-runtime-install')
    await ensureManagedAgentRuntime('codex', runtime)
    agent = await support()
  }
  assertCurrent()
  if (!agent.supported) {
    throw new Error('L’Agent Connecteurs ne peut pas ouvrir sa conversation Codex dans ce profil.')
  }
  const worker = await startPegolottiMaintenanceWorker(
    runtime,
    coordinator,
    { taskId, runId: task.run_id, status: latest.status },
    build,
    assertCurrent,
    prior?.id
  )
  requireConnectorWorkerStarted(worker.workerState)
}
