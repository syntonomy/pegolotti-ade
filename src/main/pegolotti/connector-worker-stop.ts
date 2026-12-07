import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../shared/orchestration/orchestration-runtime-capabilities'
import { HelperStopOutcome } from '../../shared/orchestration/workers/orchestration-worker-stop-receipt'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  requireMaintenanceChat,
  type PegolottiMaintenanceCoordinator
} from './maintenance-coordinator'

const stopReceipt = z.object({
  state: z.string(),
  helperStopError: z.string().nullish(),
  helpers: z.array(HelperStopOutcome).optional()
})

export async function stopPegolottiConnectorWorker(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  dispatchId: string,
  assertCurrent: () => void
): Promise<void> {
  const caller = await requireMaintenanceChat(runtime, coordinator)
  const [{ RpcDispatcher }, { ORCHESTRATION_WORKER_STOP_METHODS }] = await Promise.all([
    import('../runtime/rpc/dispatcher'),
    import('../runtime/rpc/methods/orchestration/worker/worker-stop')
  ])
  assertCurrent()
  const attemptId = randomUUID()
  const response = await new RpcDispatcher({
    runtime,
    methods: ORCHESTRATION_WORKER_STOP_METHODS
  }).dispatch(
    {
      id: attemptId,
      authToken: '',
      method: 'orchestration.workerStop',
      orchestrationRequestId: `pegolotti-connector-worker-stop-${dispatchId}-${attemptId}`,
      orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
      orchestrationCompatibilityEvidence: { agentSessionId: caller.sessionId },
      params: { dispatch: dispatchId }
    },
    {
      beforeInvoke: (admitted) => {
        assertCurrent()
        if (
          !admitted ||
          admitted.kind === 'peer' ||
          admitted.sessionId !== coordinator.sessionId ||
          admitted.workspaceId !== coordinator.workspaceId
        ) {
          throw new Error('La conversation de l’Agent Connecteurs a changé.')
        }
      }
    }
  )
  const receipt = response.ok ? stopReceipt.safeParse(response.result) : null
  if (
    !receipt?.success ||
    !['stopped', 'failed', 'succeeded', 'abandoned', 'completed'].includes(receipt.data.state) ||
    receipt.data.helperStopError ||
    receipt.data.helpers?.some(
      (helper) => !['stopped', 'already_finished'].includes(helper.outcome)
    )
  ) {
    throw new Error('L’arrêt de l’Agent Connecteurs n’est pas encore confirmé.')
  }
}
