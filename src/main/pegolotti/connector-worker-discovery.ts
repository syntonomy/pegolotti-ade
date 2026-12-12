import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../shared/orchestration/orchestration-runtime-capabilities'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  requireMaintenanceChat,
  type PegolottiMaintenanceCoordinator
} from './maintenance-coordinator'
import { CONNECTOR_WORKFLOW_RESUME_SUBJECT } from './connector-worker-block'

const discoveryMessageReceipt = z.object({
  message: z.object({ to_handle: z.string(), run_id: z.string() })
})
const portalResumeKey = randomUUID()
export async function updateConnectorWorkerDiscovery(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  task: { id: string; spec: string },
  dispatchId: string,
  assertCurrent: () => void,
  instructions: string,
  phase: 'preparation' | 'authenticated' | 'workflow' = 'authenticated',
  resumeKey = '',
  afterAccepted?: () => Promise<void>
): Promise<void> {
  const caller = await requireMaintenanceChat(runtime, coordinator)
  const [{ RpcDispatcher }, { ORCHESTRATION_SEND_METHODS }] = await Promise.all([
    import('../runtime/rpc/dispatcher'),
    import('../runtime/rpc/methods/orchestration/messaging/send-methods')
  ])
  const db = runtime.getOrchestrationDb()
  const assertDispatch = () => {
    assertCurrent()
    const current = db.getDispatchContext(task.id)
    if (
      current?.id !== dispatchId ||
      current.run_id !== coordinator.runId ||
      current.creator_orca_session_id !== caller.sessionId ||
      current.creator_dispatch_id ||
      current.status !== 'dispatched' ||
      current.capability_revoked_at ||
      db.getTask(task.id, coordinator.runId)?.status !== 'dispatched' ||
      db.getFederatedDispatch(dispatchId)
    ) {
      throw new Error('La tâche du connecteur a changé pendant la préparation du catalogue.')
    }
  }
  const revision = createHash('sha256')
    .update(instructions)
    .update(phase)
    .update(resumeKey)
    .update(portalResumeKey)
    .digest('hex')
    .slice(0, 12)
  const response = await new RpcDispatcher({
    runtime,
    methods: ORCHESTRATION_SEND_METHODS
  }).dispatch(
    {
      id: randomUUID(),
      authToken: '',
      method: 'orchestration.send',
      orchestrationRequestId: `pegolotti-connector-discovery-${dispatchId}-${revision}`,
      orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
      orchestrationCompatibilityEvidence: { agentSessionId: caller.sessionId },
      params: {
        from: caller.address,
        run: coordinator.runId,
        to: `dispatch:${dispatchId}`,
        type: 'status',
        subject:
          phase === 'workflow'
            ? CONNECTOR_WORKFLOW_RESUME_SUBJECT
            : 'Reprendre la recherche du catalogue',
        body: `${
          phase === 'workflow'
            ? 'Reprends la première étape non vérifiée du workflow natif et le brouillon conservé. Ne recommence pas le travail déjà établi. La session privée doit être contrôlée par ADE avant les lectures ; ce message ne constitue pas une preuve de connexion.'
            : phase === 'authenticated'
              ? 'La session fournisseur est vérifiée. Reprends cette tâche dans son espace de travail existant et termine la livraison du candidat déjà préparé, si présent.'
              : 'Reprends la préparation de cette demande fournisseur dans son espace de travail existant. Vérifie les destinations publiques puis ouvre le parcours de connexion officiel si nécessaire ; aucune connexion au compte n’est encore établie par cette reprise.'
        }\n\n${instructions}`
      }
    },
    {
      beforeInvoke: (admitted) => {
        assertDispatch()
        if (!admitted || admitted.kind === 'peer' || admitted.sessionId !== coordinator.sessionId) {
          throw new Error('La conversation de l’Agent Connecteurs a changé.')
        }
      }
    }
  )
  const receipt = response.ok && discoveryMessageReceipt.safeParse(response.result)
  if (
    !receipt ||
    !receipt.success ||
    receipt.data.message.to_handle !== `dispatch:${dispatchId}` ||
    receipt.data.message.run_id !== coordinator.runId
  ) {
    throw new Error('La reprise de la recherche du catalogue n’a pas été confirmée.')
  }
  if (afterAccepted) {
    await afterAccepted()
  } else {
    assertCurrent()
  }
  if (!task.spec.includes(instructions)) {
    db.db
      .prepare('UPDATE tasks SET spec = ? WHERE id = ? AND run_id = ? AND spec = ?')
      .run(`${task.spec}\n\n${instructions}`, task.id, coordinator.runId, task.spec)
  }
}
