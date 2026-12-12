import { createEasyCmdTaskActivation } from './connector-easycmd-task-activation'
import { samePegolottiCoordinator as sameCoordinator } from './orchestrated-work'
import {
  withPegolottiDatabaseAuthority,
  withoutPegolottiDatabaseAuthority
} from './database-worker/pegolotti-database-authority'
import type { PegolottiConnectorRecipeProof } from '../../shared/pegolotti-connector-recipe-proof'
import type { PegolottiConnectorRecipeDiagnostic } from '../../shared/pegolotti-connector-recipe-diagnostic'
import type {
  PegolottiConnectorActivationStatus,
  PegolottiConnectorReceipt
} from '../../shared/pegolotti-maintenance-validation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readConnectorCandidateSource } from './connector-candidate-source'
import {
  inspectConnectorCandidateManifest,
  matchesCompletedConnectorRequest
} from './connector-candidate-manifest'
import {
  verifyConnectorCandidateRecipe,
  type ConnectorDocumentVerification,
  type ConnectorLiveReadVerification
} from './connector-candidate-recipe'
import { isSupplierDocumentOperation } from './connector-activation-record'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import { easyCmdActivationKey } from './connector-easycmd-activation'
import { readPegolottiConnectorTaskRequest as readRequest } from './connector-onboarding'
import { isPegolottiConnectorRequestCancelled } from './connector-request-cancellation'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'
import { PegolottiCandidateValidation } from './maintenance-candidate-validation'

type CoordinatorValue = PegolottiMaintenanceCoordinator | PegolottiMaintenanceCoordinator[] | null

type ActivationRuntime = Pick<OrcaRuntimeService, 'getOrchestrationDb' | 'showManagedWorktree'>
type ConnectorRequest = NonNullable<ReturnType<typeof readRequest>>

export function followPegolottiConnectorActivations({
  runtime,
  store,
  coordinator,
  coordinatorRevision,
  verifyPrestaShopDocuments,
  verifyLiveRead,
  onReceipt
}: {
  runtime: ActivationRuntime
  store: Pick<
    PegolottiConnectorActivationStore,
    'read' | 'complete' | 'activeDelivery' | 'revision'
  > &
    Partial<Pick<PegolottiConnectorActivationStore, 'nativeCandidate'>>
  coordinator: () => CoordinatorValue | Promise<CoordinatorValue>
  coordinatorRevision?: () => number
  verifyPrestaShopDocuments?: ConnectorDocumentVerification
  verifyLiveRead?: ConnectorLiveReadVerification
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

  let coordinatorSnapshot: PegolottiMaintenanceCoordinator[] = []
  let snapshotRevision: number | undefined
  let asynchronousCoordinator = false

  async function loadCoordinators(): Promise<void> {
    const revision = coordinatorRevision?.()
    const pending = coordinator()
    asynchronousCoordinator = pending instanceof Promise
    if (asynchronousCoordinator && !coordinatorRevision) {
      throw new Error('La lecture des coordinateurs exige une preuve de version.')
    }
    const current = await pending
    if (stopped || coordinatorRevision?.() !== revision) {
      return
    }
    coordinatorSnapshot = Array.isArray(current) ? current : current ? [current] : []
    snapshotRevision = revision
  }

  function coordinators(ownMutation = false): PegolottiMaintenanceCoordinator[] {
    if (asynchronousCoordinator) {
      const revision = coordinatorRevision?.()
      return snapshotRevision !== undefined &&
        (revision === snapshotRevision || (ownMutation && revision === snapshotRevision + 1))
        ? coordinatorSnapshot
        : []
    }
    const current = coordinator()
    return current instanceof Promise ? [] : current ? [current].flat() : []
  }

  const forRun = (runId: string, ownMutation = false) =>
    coordinators(ownMutation).find((entry) => entry.runId === runId) ?? null

  const bundledReceipt = async (taskId: string) => {
    const receipt = await store.read(easyCmdActivationKey(taskId))
    return receipt?.status === 'activated' && receipt.portalProof ? receipt : null
  }

  const activateEasyCmd = createEasyCmdTaskActivation({
    runtime,
    store,
    loadCoordinators,
    coordinatorForRun: forRun,
    isStopped: () => stopped,
    checking: checkingEasyCmd,
    bundledReceipt,
    onReceipt,
    onSettled: wake
  })

  function current(
    expected: PegolottiMaintenanceCoordinator,
    request: ConnectorRequest,
    dispatchId: string,
    ownMutation = false
  ): boolean {
    if (
      stopped ||
      !sameCoordinator(expected, forRun(expected.runId, ownMutation)) ||
      checkingEasyCmd.has(request.taskId)
    ) {
      return false
    }
    return (
      !isPegolottiConnectorRequestCancelled(db.getTask(request.taskId)) &&
      matchesCompletedConnectorRequest(readRequest(runtime, request.taskId), request) &&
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
      const revision = store.revision()
      if (await bundledReceipt(request.taskId)) {
        return
      }
      const isCurrent = (ownMutation = false) =>
        current(expected, request, dispatchId, ownMutation) &&
        (store.revision() === revision || (ownMutation && store.revision() === revision + 1))
      if (!isCurrent()) {
        return
      }
      const source = await readConnectorCandidateSource({
        runtime,
        store,
        coordinator: expected,
        taskId: request.taskId,
        dispatchId,
        validator,
        isCurrent
      })
      if (!source || !isCurrent()) {
        return
      }
      const { blob, contentVersion } = source
      let result = await inspectConnectorCandidateManifest(blob, request, store)
      if (typeof result !== 'string' && request.requiresCheckout && !result.checkout) {
        result = 'checkout-missing'
      }
      let recipeProof: PegolottiConnectorRecipeProof | undefined
      let diagnostic: PegolottiConnectorRecipeDiagnostic | undefined
      if (typeof result !== 'string') {
        const verdict = await verifyConnectorCandidateRecipe(
          result,
          request.taskId,
          () => isCurrent(),
          request.repair ? async () => true : verifyPrestaShopDocuments,
          verifyLiveRead,
          (failure) => {
            diagnostic = failure
          }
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
      if (!isCurrent()) {
        return
      }
      const operation = request.repair?.operation
      const receipt = await withPegolottiDatabaseAuthority(
        () => {
          if (!isCurrent(true)) {
            throw new Error('L’autorisation du connecteur a changé avant son activation.')
          }
        },
        () =>
          store.complete(
            {
              taskId: request.taskId,
              dispatchId,
              commit: contentVersion,
              ...(request.repair && {
                replacesDispatchId: request.repair.replacesDispatchId,
                ...(isSupplierDocumentOperation(operation) && { documentRecovery: operation })
              })
            },
            result,
            recipeProof,
            diagnostic
          )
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
      const request = readRequest(runtime, task.id)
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
      if ((await store.read(dispatch.id)) || (await bundledReceipt(task.id))) {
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
    await loadCoordinators()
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
      void withoutPegolottiDatabaseAuthority(() => drain())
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
    async status(taskId: string): Promise<PegolottiConnectorActivationStatus | null> {
      await loadCoordinators()
      const request = readRequest(runtime, taskId)
      if (stopped || !request || !forRun(request.runId)) {
        return null
      }
      const receipt = await bundledReceipt(taskId)
      if (receipt) {
        return receipt
      }
      if (validating === taskId || checkingEasyCmd.has(taskId)) {
        return { status: 'validating' }
      }
      const dispatch = db.getDispatchContext(taskId)
      return dispatch ? await store.read(dispatch.id) : null
    }
  }
}
