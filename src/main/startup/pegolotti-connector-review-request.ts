import { randomUUID } from 'node:crypto'
import { app } from 'electron'
import { pegolottiConnectorReviewInputSchema } from '../../shared/pegolotti-connector-review'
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
  isOriginCurrent: () => boolean
): Promise<PegolottiConnectorRequestResult> {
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
  const key = JSON.stringify([input.profileId, input.supplierId])
  const previous = pending.get(key)
  if (previous?.profile === profile && previous.runtime === runtime) {
    return previous.promise
  }
  const promise = reviewConnector(runtime, input, getLogs(), current)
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

async function reviewConnector(
  runtime: OrcaRuntimeService,
  input: ReturnType<typeof pegolottiConnectorReviewInputSchema.parse>,
  logs: PegolottiLogStore,
  current: () => boolean
): Promise<PegolottiConnectorRequestResult> {
  const store = pegolottiConnectorStoreForProfile(input.profileId)
  const active = await store.activeDelivery(input.supplierId)
  if (
    !current() ||
    !active ||
    active.manifest.version === 4 ||
    !isGeneratedId(active.dispatchId, 'ctx')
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
      source: 'user',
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
    for (const task of runtime
      .getOrchestrationDb()
      .listTasks({ runId: context.coordinator.runId })) {
      const existing = readPegolottiConnectorTaskRequest(runtime, task.id)
      if (
        ['pending', 'ready', 'dispatched'].includes(task.status) &&
        !isPegolottiConnectorRequestCancelled(task) &&
        existing?.repair?.supplierId === input.supplierId &&
        existing.repair.replacesDispatchId === active.dispatchId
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
    const incident = await logs.recordConnectorReview({
      supplierId: input.supplierId,
      reason: input.reason,
      replacesDispatchId: active.dispatchId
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
