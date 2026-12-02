import type { PegolottiConnectorRecipeProof } from '../../shared/pegolotti-connector-recipe-proof'
import type {
  PegolottiConnectorActivationStatus,
  PegolottiConnectorReceipt
} from '../../shared/pegolotti-maintenance-validation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readPegolottiConnectorCandidateBlob } from './connector-candidate-artifact'
import {
  inspectConnectorCandidateManifest,
  matchesCompletedConnectorRequest
} from './connector-candidate-manifest'
import {
  verifyConnectorCandidateRecipe,
  type ConnectorDocumentVerification
} from './connector-candidate-recipe'
import {
  isSupplierDocumentOperation,
  pegolottiConnectorIdForOrigin
} from './connector-activation-record'
import type { PegolottiConnectorActivationStore } from './connector-activation-store'
import {
  easyCmdActivationKey,
  easyCmdActivationVersion,
  verifyEasyCmdActivation,
  type EasyCmdActivationDiscovery
} from './connector-easycmd-activation'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'
import { PegolottiCandidateValidation } from './maintenance-candidate-validation'

type ActivationRuntime = Pick<OrcaRuntimeService, 'getOrchestrationDb' | 'showManagedWorktree'>
type ConnectorRequest = NonNullable<ReturnType<typeof readPegolottiConnectorTaskRequest>>

function sameCoordinator(
  left: PegolottiMaintenanceCoordinator,
  right: PegolottiMaintenanceCoordinator | null
): boolean {
  return (
    left.runId === right?.runId &&
    left.workspaceId === right.workspaceId &&
    left.sessionId === right.sessionId
  )
}

export function followPegolottiConnectorActivations({
  runtime,
  store,
  coordinator,
  verifyPrestaShopDocuments,
  onReceipt
}: {
  runtime: ActivationRuntime
  store: Pick<PegolottiConnectorActivationStore, 'read' | 'complete' | 'activeDelivery'>
  coordinator: () => PegolottiMaintenanceCoordinator | PegolottiMaintenanceCoordinator[] | null
  verifyPrestaShopDocuments?: ConnectorDocumentVerification
  onReceipt: (receipt: PegolottiConnectorReceipt) => void
}) {
  const db = runtime.getOrchestrationDb()
  const validator = new PegolottiCandidateValidation()
  const settled = new Set<string>()
  const checkingEasyCmd = new Set<string>()
  let validating: string | undefined
  let scheduled = false
  let running = false
  let stopped = false

  function coordinators(): PegolottiMaintenanceCoordinator[] {
    const current = coordinator()
    return Array.isArray(current) ? current : current ? [current] : []
  }

  const forRun = (runId: string) => coordinators().find((entry) => entry.runId === runId) ?? null

  const bundledReceipt = (taskId: string) => {
    const receipt = store.read(easyCmdActivationKey(taskId))
    return receipt?.status === 'activated' && receipt.portalProof ? receipt : null
  }

  async function activateEasyCmd(
    taskId: string,
    workerDispatchId: string,
    discovery: EasyCmdActivationDiscovery,
    isCurrent: () => boolean
  ): Promise<boolean> {
    const request = readPegolottiConnectorTaskRequest(runtime, taskId)
    const expected = request && forRun(request.runId)
    if (!request || request.repair || !expected) {
      return false
    }
    const currentRequest = () => {
      if (stopped || !isCurrent() || !sameCoordinator(expected, forRun(expected.runId))) {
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
    if (!currentRequest() || checkingEasyCmd.has(taskId)) {
      return false
    }
    const dispatchId = easyCmdActivationKey(taskId)
    const supplierId = pegolottiConnectorIdForOrigin(request.origin)
    const active = store.activeDelivery(supplierId)
    if (active) {
      return active.dispatchId === dispatchId && bundledReceipt(taskId) !== null
    }
    checkingEasyCmd.add(taskId)
    let receipt: PegolottiConnectorReceipt
    try {
      const verified = await verifyEasyCmdActivation(request, discovery, currentRequest)
      if (!verified || !currentRequest()) {
        return false
      }
      receipt = store.complete(
        { taskId, dispatchId, commit: easyCmdActivationVersion(verified.manifest) },
        verified.manifest,
        verified.proof
      )
    } catch {
      return false
    } finally {
      checkingEasyCmd.delete(taskId)
      wake()
    }
    if (receipt.status !== 'activated') {
      return false
    }
    onReceipt(receipt)
    return true
  }

  function current(
    expected: PegolottiMaintenanceCoordinator,
    request: ConnectorRequest,
    dispatchId: string
  ): boolean {
    if (
      stopped ||
      !sameCoordinator(expected, forRun(expected.runId)) ||
      checkingEasyCmd.has(request.taskId) ||
      bundledReceipt(request.taskId)
    ) {
      return false
    }
    const source = readPegolottiConnectorTaskRequest(runtime, request.taskId)
    return (
      matchesCompletedConnectorRequest(source, request) &&
      db.getDispatchContext(request.taskId)?.id === dispatchId
    )
  }

  async function accept(
    expected: PegolottiMaintenanceCoordinator,
    request: ConnectorRequest,
    dispatchId: string
  ): Promise<void> {
    validating = request.taskId
    try {
      const candidate = await validator.inspectConnector(runtime, expected, request.taskId)
      if (candidate.status !== 'checks-required' || !current(expected, request, dispatchId)) {
        return
      }
      const blob = await readPegolottiConnectorCandidateBlob(
        runtime,
        expected,
        request.taskId,
        candidate
      )
      if (!current(expected, request, dispatchId)) {
        return
      }
      let result = inspectConnectorCandidateManifest(blob, request, store)
      let recipeProof: PegolottiConnectorRecipeProof | undefined
      if (typeof result !== 'string') {
        const verdict = await verifyConnectorCandidateRecipe(
          result,
          request.taskId,
          () => current(expected, request, dispatchId),
          request.repair ? async () => true : verifyPrestaShopDocuments
        )
        if (verdict === undefined) {
          return
        }
        if (verdict === 'recipe-failed') {
          result = verdict
        } else {
          recipeProof = verdict
        }
      }
      if (!current(expected, request, dispatchId)) {
        return
      }
      const operation = request.repair?.operation
      const receipt = store.complete(
        {
          taskId: request.taskId,
          dispatchId,
          commit: candidate.commit,
          ...(request.repair && {
            replacesDispatchId: request.repair.replacesDispatchId,
            ...(isSupplierDocumentOperation(operation) && { documentRecovery: operation })
          })
        },
        result,
        recipeProof
      )
      settled.add(dispatchId)
      onReceipt(receipt)
    } finally {
      validating = undefined
    }
  }

  async function drainRun(expected: PegolottiMaintenanceCoordinator): Promise<void> {
    for (const task of db.listTasks({ runId: expected.runId, status: 'completed' })) {
      if (stopped || !sameCoordinator(expected, forRun(expected.runId))) {
        return
      }
      const request = readPegolottiConnectorTaskRequest(runtime, task.id)
      const dispatch = request && db.getDispatchContext(request.taskId)
      if (
        !request ||
        request.repair?.diagnosis ||
        !dispatch ||
        settled.has(dispatch.id) ||
        checkingEasyCmd.has(task.id)
      ) {
        continue
      }
      if (store.read(dispatch.id) || bundledReceipt(task.id)) {
        settled.add(dispatch.id)
        continue
      }
      try {
        await accept(expected, request, dispatch.id)
      } catch {
        console.warn('[pegolotti] La vérification d’un connecteur reprendra au prochain contrôle.')
      }
    }
  }

  async function drain(): Promise<void> {
    for (const expected of coordinators()) {
      await drainRun(expected)
    }
  }

  function wake(): void {
    if (stopped || scheduled) {
      return
    }
    scheduled = true
    if (running) {
      return
    }
    queueMicrotask(() => {
      scheduled = false
      running = true
      void drain()
        .catch(() => console.warn('[pegolotti] La recette des connecteurs a été interrompue.'))
        .finally(() => {
          running = false
          if (scheduled) {
            scheduled = false
            wake()
          }
        })
    })
  }

  const unsubscribe = db.crewChanges.subscribe((facets) => {
    if (facets.has('topology')) {
      wake()
    }
  })
  wake()

  return {
    activateEasyCmd,
    refresh: wake,
    stop(): void {
      stopped = true
      unsubscribe()
    },
    status(taskId: string): PegolottiConnectorActivationStatus | null {
      const request = readPegolottiConnectorTaskRequest(runtime, taskId)
      if (stopped || !request || !forRun(request.runId)) {
        return null
      }
      const receipt = bundledReceipt(taskId)
      if (receipt) {
        return receipt
      }
      if (validating === taskId || checkingEasyCmd.has(taskId)) {
        return { status: 'validating' }
      }
      const dispatch = db.getDispatchContext(taskId)
      return dispatch ? store.read(dispatch.id) : null
    }
  }
}
