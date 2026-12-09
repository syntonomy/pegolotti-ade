import { randomUUID } from 'node:crypto'
import { app } from 'electron'
import {
  pegolottiConnectorReviewInputSchema,
  pegolottiConnectorReviewLocalProofSchema,
  type PegolottiConnectorReviewNativeOrigin
} from '../../shared/pegolotti-connector-review'
import type { PegolottiConnectorRequestResult } from '../../shared/pegolotti-connector-checklist'
import type { PegolottiLog } from '../../shared/pegolotti-logs'
import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import {
  readPegolottiConnectorTaskRequest,
  requestPegolottiConnectorRepair
} from '../pegolotti/connector-onboarding'
import { startConnectorTask } from '../pegolotti/connector-onboarding-worker'
import { isPegolottiConnectorRequestCancelled } from '../pegolotti/connector-request-cancellation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { isGeneratedId } from '../runtime/orchestration/db/generated-id'
import { mainProcessState as state } from './main-process-state'
import { pegolottiConnectorIncidentContext } from './pegolotti-connector-incident-context'
import {
  pegolottiConnectorStoreForProfile,
  refreshPegolottiConnectorActivation
} from './pegolotti-connector-activation'
import { publishPegolottiLogs } from './pegolotti-incident-dispatch'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { connectorInitialImportProgress } from './pegolotti-connector-workflow-overview'
import type { ConnectorWorkflowRecoveryOutcome } from '../pegolotti/connector-workflow-recovery-contract'
type ReviewResult = PegolottiConnectorRequestResult & {
  cancelled?: true
  recovery?: ConnectorWorkflowRecoveryOutcome
}

const pending = new Map<
  string,
  {
    profile: typeof state.activeOrcaProfile
    runtime: OrcaRuntimeService
    promise: Promise<PegolottiConnectorRequestResult>
  }
>()

export async function requestPegolottiConnectorReview(
  runtime: OrcaRuntimeService,
  value: unknown,
  getLogs: () => PegolottiLogStore,
  isOriginCurrent: () => boolean,
  nativeOrigin?: PegolottiConnectorReviewNativeOrigin
): Promise<ReviewResult> {
  const input = pegolottiConnectorReviewInputSchema.parse(value)
  const profile = state.activeOrcaProfile
  const current = () =>
    state.runtime === runtime &&
    state.activeOrcaProfile === profile &&
    profile?.profile.id === input.profileId &&
    isOriginCurrent()
  if (!current()) {
    throw new Error('Le profil de la demande de vérification a changé.')
  }
  if (!state.store?.isPegolottiDesktopProfile()) {
    return { agent: 'not-configured' }
  }
  if (nativeOrigin) {
    pegolottiConnectorReviewLocalProofSchema.parse(nativeOrigin.proof)
    await assertNativeReviewSource(runtime, input, nativeOrigin, current)
  }
  const key = JSON.stringify([input.profileId, input.supplierId])
  const previous = pending.get(key)
  if (previous?.profile === profile && previous.runtime === runtime) {
    return previous.promise
  }
  const promise = reviewConnector(runtime, input, getLogs(), current, nativeOrigin)
  const entry = { profile, runtime, promise }
  pending.set(key, entry)
  try {
    return await promise
  } finally {
    if (pending.get(key) === entry) {
      pending.delete(key)
    }
  }
}

async function assertNativeReviewSource(
  runtime: OrcaRuntimeService,
  input: ReturnType<typeof pegolottiConnectorReviewInputSchema.parse>,
  origin: PegolottiConnectorReviewNativeOrigin,
  current: () => boolean
) {
  const proof = origin.proof
  const db = runtime.getOrchestrationDb()
  const task = db.getTask(proof.taskId)
  const dispatch = db.getDispatchContext(proof.taskId)
  const active = await pegolottiConnectorStoreForProfile(input.profileId).activeDelivery(
    input.supplierId
  )
  if (
    origin.source !== 'agent' ||
    !current() ||
    task?.status !== 'completed' ||
    dispatch?.id !== proof.dispatchId ||
    dispatch.status !== 'completed' ||
    active?.dispatchId !== proof.dispatchId ||
    active.commit !== proof.commit ||
    active.manifest.origin !== proof.origin ||
    Date.now() - Date.parse(proof.observedAt) < 0 ||
    Date.now() - Date.parse(proof.observedAt) > 300_000
  ) {
    throw new Error('La preuve de lecture locale ne correspond plus à la livraison active.')
  }
  const service = getPegolottiServiceForProfile(input.profileId)
  const page = await service.commerce.list(input.supplierId, proof.query, 0, 10)
  const records = await service.supplierRecords('suppliers')
  const supplier = records.suppliers.find(({ id }) => id === input.supplierId)
  const afterState = await service.commerce.state(input.supplierId)
  const after = await pegolottiConnectorStoreForProfile(input.profileId).activeDelivery(
    input.supplierId
  )
  if (
    !current() ||
    page.state.runId !== proof.scanId ||
    afterState.runId !== proof.scanId ||
    afterState.status !== 'complete' ||
    afterState.updatedAt !== page.state.updatedAt ||
    connectorInitialImportProgress(page.state, supplier).status !== 'complete' ||
    JSON.stringify(page.products.map(({ id }) => id).sort()) !==
      JSON.stringify([...proof.productIds].sort()) ||
    after?.dispatchId !== proof.dispatchId ||
    after.commit !== proof.commit ||
    after.manifest.origin !== proof.origin ||
    getPegolottiServiceForProfile(input.profileId) !== service
  ) {
    throw new Error('Le catalogue local a changé ou son import n’est pas terminé.')
  }
}

async function reviewConnector(
  runtime: OrcaRuntimeService,
  input: ReturnType<typeof pegolottiConnectorReviewInputSchema.parse>,
  logs: PegolottiLogStore,
  current: () => boolean,
  nativeOrigin?: PegolottiConnectorReviewNativeOrigin
): Promise<ReviewResult> {
  const store = pegolottiConnectorStoreForProfile(input.profileId)
  const active = await store.activeDelivery(input.supplierId)
  if (
    !current() ||
    !active ||
    (active.manifest.version === 4
      ? nativeOrigin !== undefined || !/^bundled:task_[a-f0-9]{12}$/u.test(active.dispatchId)
      : !isGeneratedId(active.dispatchId, 'ctx'))
  ) {
    throw new Error('Ce connecteur actif ne peut pas être vérifié par cette demande.')
  }
  const now = new Date().toISOString()
  const request: PegolottiLog = {
    id: randomUUID(),
    supplierId: input.supplierId,
    code: 'incompatible-response',
    operation: 'catalogue',
    category: 'incident',
    build: app.getVersion(),
    firstAt: now,
    lastAt: now,
    occurrences: 1,
    runId: null,
    httpStatus: null,
    retryAt: null,
    connectorReview: {
      id: randomUUID(),
      ...(nativeOrigin ?? { source: 'user' as const }),
      reason: input.reason,
      replacesDispatchId: active.dispatchId
    }
  }
  const context = await pegolottiConnectorIncidentContext(
    runtime,
    input.profileId,
    logs,
    request,
    current
  )
  if (
    !context ||
    (await store.activeDelivery(input.supplierId))?.dispatchId !== active.dispatchId
  ) {
    throw new Error('La livraison active du connecteur a changé.')
  }
  context.assertCurrent()
  return withPegolottiDatabaseAuthority(context.assertCurrent, async () => {
    if (nativeOrigin) {
      await assertNativeReviewSource(runtime, input, nativeOrigin, context.isCurrent)
    }
    const repairs = runtime
      .getOrchestrationDb()
      .listTasks({ runId: context.coordinator.runId })
      .flatMap((task) => {
        const repair = readPegolottiConnectorTaskRequest(runtime, task.id)?.repair
        return repair?.supplierId === input.supplierId &&
          repair.replacesDispatchId === active.dispatchId
          ? [{ task, repair }]
          : []
      })
    for (const { task } of repairs) {
      if (
        ['pending', 'ready', 'dispatched'].includes(task.status) &&
        !isPegolottiConnectorRequestCancelled(task)
      ) {
        return startConnectorTask(
          runtime,
          context.coordinator,
          { runId: task.run_id, taskId: task.id, status: task.status },
          app.getVersion(),
          context.isCurrent
        )
      }
    }
    if (nativeOrigin) {
      for (const { task, repair } of repairs) {
        const previous = repair.reviewOrigin
        if (
          previous?.source === 'agent' &&
          previous.proof.taskId === nativeOrigin.proof.taskId &&
          previous.proof.dispatchId === nativeOrigin.proof.dispatchId &&
          previous.proof.commit === nativeOrigin.proof.commit
        ) {
          if (task.status === 'failed' && !isPegolottiConnectorRequestCancelled(task)) {
            const { resumeConnectorWorkflowRecovery } =
              await import('./pegolotti-connector-workflow-recovery')
            const recovery = await resumeConnectorWorkflowRecovery(
              runtime,
              input.profileId,
              logs,
              context.coordinator,
              task.id,
              context.assertCurrent
            )
            context.assertCurrent()
            const latest = runtime.getOrchestrationDb().getTask(task.id, task.run_id)
            return {
              task: { runId: task.run_id, taskId: task.id, status: latest?.status ?? task.status },
              agent: recovery === 'resumed' ? 'started' : 'waiting',
              recovery
            }
          }
          return {
            task: { runId: task.run_id, taskId: task.id, status: task.status },
            agent: 'waiting',
            ...(isPegolottiConnectorRequestCancelled(task) && { cancelled: true as const })
          }
        }
      }
    }
    const incident = await logs.recordConnectorReview({
      supplierId: input.supplierId,
      reason: input.reason,
      replacesDispatchId: active.dispatchId,
      ...(nativeOrigin && { origin: nativeOrigin })
    })
    context.assertCurrent()
    const result = await requestPegolottiConnectorRepair(
      runtime,
      context.coordinator,
      incident,
      context.isCurrent,
      store
    )
    context.assertCurrent()
    if (!result) {
      throw new Error('La vérification du connecteur ne peut pas démarrer sur cette livraison.')
    }
    refreshPegolottiConnectorActivation()
    publishPegolottiLogs(input.profileId)
    return result
  })
}
