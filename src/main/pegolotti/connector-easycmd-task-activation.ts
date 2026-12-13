import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import {
  easyCmdActivationKey,
  easyCmdActivationVersion,
  easyCmdCartProbeBuild,
  reusableEasyCmdCartProof,
  verifyEasyCmdActivation,
  type EasyCmdActivationDiscovery
} from './connector-easycmd-activation'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'
import type { ConnectorWorkflowContext } from './connector-workflow-authoring'
import { testEasyCmdOrderDraft } from './connector-easycmd-workflow'
import { samePegolottiCoordinator as sameCoordinator } from './orchestrated-work'
import type { PegolottiLogReporter } from './pegolotti-logs'

export function createEasyCmdTaskActivation({
  runtime,
  store,
  loadCoordinators,
  coordinatorForRun,
  isStopped,
  checking,
  bundledReceipt,
  onReceipt,
  onSettled
}: {
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>
  store: Pick<
    PegolottiConnectorActivationStore,
    'activeDelivery' | 'complete' | 'read' | 'revision'
  >
  loadCoordinators(): Promise<void>
  coordinatorForRun(runId: string, ownMutation?: boolean): PegolottiMaintenanceCoordinator | null
  isStopped(): boolean
  checking: Set<string>
  bundledReceipt(taskId: string): Promise<PegolottiConnectorReceipt | null>
  onReceipt(receipt: PegolottiConnectorReceipt): void
  onSettled(): void
}) {
  const db = runtime.getOrchestrationDb()
  return async function activateEasyCmd(
    taskId: string,
    workerDispatchId: string,
    discovery: EasyCmdActivationDiscovery,
    isCurrent: (ownMutation?: boolean) => boolean,
    test: { profileId: string; workflow: ConnectorWorkflowContext; report?: PegolottiLogReporter }
  ): Promise<boolean> {
    await loadCoordinators()
    const request = readPegolottiConnectorTaskRequest(runtime, taskId)
    const expected = request && coordinatorForRun(request.runId)
    if (!request || request.repair?.diagnosis || !expected) {
      return false
    }
    const currentRequest = (ownMutation = false) => {
      if (
        isStopped() ||
        !isCurrent(ownMutation) ||
        !sameCoordinator(expected, coordinatorForRun(expected.runId, ownMutation))
      ) {
        return false
      }
      const latest = readPegolottiConnectorTaskRequest(runtime, taskId)
      const worker = db.getDispatchContext(taskId)
      return (
        latest?.runId === request.runId &&
        latest.origin === request.origin &&
        latest.name === request.name &&
        latest.status === 'dispatched' &&
        JSON.stringify(latest.repair) === JSON.stringify(request.repair) &&
        worker?.id === workerDispatchId &&
        worker.status === 'dispatched' &&
        worker.run_id === expected.runId &&
        worker.creator_orca_session_id === expected.sessionId &&
        !worker.capability_revoked_at
      )
    }
    if (!currentRequest() || checking.has(taskId)) {
      return false
    }
    const dispatchId = easyCmdActivationKey(taskId)
    const supplierId = pegolottiConnectorIdForOrigin(request.origin)
    const active = await store.activeDelivery(supplierId)
    if (!currentRequest()) {
      return false
    }
    if (active) {
      if (active.dispatchId === dispatchId) {
        return (await bundledReceipt(taskId)) !== null
      }
      if (
        !request.repair ||
        request.repair.supplierId !== supplierId ||
        request.repair.replacesDispatchId !== active.dispatchId ||
        active.manifest.version !== 4 ||
        !active.verifiedAccountKey
      ) {
        return false
      }
    } else if (request.repair) {
      return false
    }
    checking.add(taskId)
    let receipt: PegolottiConnectorReceipt
    try {
      const verified = await verifyEasyCmdActivation(
        request,
        discovery,
        currentRequest,
        async (manifest, accountKey) => {
          if (active && accountKey !== active.verifiedAccountKey) {
            throw new Error('connector-account-changed')
          }
          if (active?.manifest.version === 4 && active.manifest.documents) {
            manifest.documents = { ...active.manifest.documents, ...manifest.documents }
          }
          const reused = active
            ? await reusableEasyCmdCartProof(store.read, active, manifest, accountKey, {
                build: easyCmdCartProbeBuild(),
                now: Date.now()
              })
            : null
          return testEasyCmdOrderDraft(
            test.profileId,
            manifest,
            accountKey,
            { ...test.workflow, current: currentRequest, ownerCurrent: test.workflow.current },
            reused ?? undefined,
            test.report
          )
        }
      )
      if (!verified || !currentRequest()) {
        return false
      }
      const scope = { origin: request.origin, taskId }
      const revision = store.revision(scope)
      const authority = () => {
        const latest = store.revision(scope)
        if (!currentRequest(true) || (latest !== revision && latest !== revision + 1)) {
          throw new Error('L’autorisation du connecteur a changé avant son activation.')
        }
      }
      receipt = await withPegolottiDatabaseAuthority(authority, () =>
        store.complete(
          {
            taskId,
            dispatchId,
            commit: easyCmdActivationVersion(verified.manifest),
            ...(active && { replacesDispatchId: active.dispatchId })
          },
          verified.manifest,
          verified.proof
        )
      )
    } finally {
      checking.delete(taskId)
      onSettled()
    }
    if (receipt.status !== 'activated') {
      return false
    }
    onReceipt(receipt)
    return true
  }
}
