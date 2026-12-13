import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type {
  PegolottiArchiveConnectorRequest,
  PegolottiArchiveConnectorResult,
  PegolottiConnectorLifecycle,
  PegolottiConnectorLifecycleScope,
  PegolottiRestoreConnectorRequest,
  PegolottiRestoreConnectorResult
} from '../../shared/pegolotti-connector-lifecycle'
import type { Store } from '../persistence/loading-store/store'
import { generateId } from '../runtime/orchestration/db/generated-id'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import {
  connectorScheduleIsBusy,
  connectorSchedules,
  pauseConnectorSchedules
} from './connector-native-schedules'
import { archivedConnectorIdentity } from './archived-supplier-adapter'
import {
  verifyConnectorCandidateRecipe,
  type ConnectorLiveReadVerification
} from './connector-candidate-recipe'
import type { followSupplierConnectorDeployments } from './supplier-connector-deployments'

type Deployment = Pick<
  ReturnType<typeof followSupplierConnectorDeployments>,
  'canArchive' | 'retire'
>

export async function readConnectorLifecycle(
  registry: AwaitableDatabaseMethods<Omit<PegolottiConnectorActivationStore, 'revision'>>,
  { supplierId }: PegolottiConnectorLifecycleScope
): Promise<PegolottiConnectorLifecycle | null> {
  const active = await registry.activeDelivery(supplierId)
  if (active) {
    const previous = await registry.previousDelivery(active)
    return {
      status: 'active',
      origin: active.manifest.origin,
      version: {
        dispatchId: active.dispatchId,
        commit: active.commit,
        revision: active.revision ?? 0
      },
      ...(previous && { previous: { dispatchId: previous.dispatchId, commit: previous.commit } })
    }
  }
  const archived = (await registry.archived()).find(({ id }) => id === supplierId)
  return archived ? { status: 'archived', origin: archived.origin } : null
}

export async function restoreActiveConnector(
  registry: AwaitableDatabaseMethods<Omit<PegolottiConnectorActivationStore, 'revision'>>,
  store: Pick<Store, 'listAutomations' | 'listAutomationRuns'>,
  deployment: Pick<ReturnType<typeof followSupplierConnectorDeployments>, 'canArchive' | 'refresh'>,
  request: PegolottiRestoreConnectorRequest,
  isCurrent: () => boolean,
  isUpdatingSchedule: () => boolean,
  verifyLiveRead: ConnectorLiveReadVerification
): Promise<PegolottiRestoreConnectorResult> {
  const { supplierId, dispatchId, commit, revision, previousDispatchId } = request
  const active = await registry.activeDelivery(supplierId)
  if (
    !isCurrent() ||
    !active ||
    active.dispatchId !== dispatchId ||
    active.commit !== commit ||
    (active.revision ?? 0) !== revision
  ) {
    return 'changed'
  }
  const previous = await registry.previousDelivery(active)
  if (previous?.dispatchId !== previousDispatchId) {
    return 'changed'
  }
  const busy = () =>
    !deployment.canArchive(supplierId) ||
    isUpdatingSchedule() ||
    connectorScheduleIsBusy(
      store,
      connectorSchedules(store, supplierId).map(({ id }) => id)
    )
  if (busy()) {
    return 'busy'
  }
  const proof = await verifyConnectorCandidateRecipe(
    previous.manifest,
    previous.taskId,
    isCurrent,
    async () => true,
    verifyLiveRead
  )
  if (proof === 'recipe-failed') {
    return 'recipe-failed'
  }
  if (!proof || !isCurrent()) {
    return 'changed'
  }
  if (busy()) {
    return 'busy'
  }
  const result = await registry.complete(
    {
      taskId: previous.taskId,
      dispatchId: generateId('ctx'),
      commit: previous.commit,
      replacesDispatchId: dispatchId
    },
    previous.manifest,
    proof
  )
  if (result.status !== 'activated') {
    return 'changed'
  }
  await deployment.refresh()
  return 'restored'
}

export async function archiveActiveConnector(
  registry: AwaitableDatabaseMethods<Omit<PegolottiConnectorActivationStore, 'revision'>>,
  store: Store,
  deployment: Deployment,
  request: PegolottiArchiveConnectorRequest,
  isUpdatingSchedule: () => boolean,
  onScheduleChange: () => void
): Promise<PegolottiArchiveConnectorResult> {
  const { supplierId, dispatchId, commit, revision } = request
  const active = await registry.activeDelivery(supplierId)
  const historical = active && archivedConnectorIdentity(active.manifest)
  if (
    !active ||
    !historical ||
    active.dispatchId !== dispatchId ||
    active.commit !== commit ||
    (active.revision ?? 0) !== revision
  ) {
    return 'changed'
  }
  const schedules = connectorSchedules(store, supplierId)
  if (
    !deployment.canArchive(supplierId) ||
    isUpdatingSchedule() ||
    connectorScheduleIsBusy(
      store,
      schedules.map(({ id }) => id)
    )
  ) {
    return 'busy'
  }
  if (
    !(await registry.archiveOrigin(
      historical.origin,
      request,
      schedules.filter(({ enabled }) => enabled).map(({ id }) => id)
    ))
  ) {
    return 'changed'
  }
  await deployment.retire(supplierId, historical.adapter)
  if (pauseConnectorSchedules(store, [supplierId])) {
    onScheduleChange()
    await store.flushPendingOrThrowAsync({ drainToStableGeneration: false }).catch(() => {
      console.warn(
        '[pegolotti] La pause des suivis du connecteur retiré sera vérifiée au redémarrage.'
      )
    })
  }
  return 'archived'
}
