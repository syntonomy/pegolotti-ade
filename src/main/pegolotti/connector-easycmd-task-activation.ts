import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import {
  easyCmdActivationKey,
  easyCmdActivationVersion,
  verifyEasyCmdActivation,
  type EasyCmdActivationDiscovery
} from './connector-easycmd-activation'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'
import { samePegolottiCoordinator as sameCoordinator } from './orchestrated-work'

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
  store: Pick<PegolottiConnectorActivationStore, 'activeDelivery' | 'complete' | 'revision'>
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
    isCurrent: (ownMutation?: boolean) => boolean
  ): Promise<boolean> {
    await loadCoordinators()
    const request = readPegolottiConnectorTaskRequest(runtime, taskId)
    const expected = request && coordinatorForRun(request.runId)
    if (!request || request.repair || !expected) {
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
        !latest.repair &&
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
    if (active) {
      return active.dispatchId === dispatchId && (await bundledReceipt(taskId)) !== null
    }
    checking.add(taskId)
    let receipt: PegolottiConnectorReceipt
    try {
      const verified = await verifyEasyCmdActivation(request, discovery, currentRequest)
      if (!verified || !currentRequest()) {
        return false
      }
      const revision = store.revision()
      const authority = () => {
        if (
          !currentRequest(true) ||
          (store.revision() !== revision && store.revision() !== revision + 1)
        ) {
          throw new Error('L’autorisation du connecteur a changé avant son activation.')
        }
      }
      receipt = await withPegolottiDatabaseAuthority(authority, () =>
        store.complete(
          { taskId, dispatchId, commit: easyCmdActivationVersion(verified.manifest) },
          verified.manifest,
          verified.proof
        )
      )
    } catch {
      return false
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
