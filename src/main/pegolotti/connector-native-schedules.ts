import { isFinalAutomationRunStatus } from '../../shared/automations/history/automation-run'
import type { PegolottiConnectorId, PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { Store } from '../persistence/loading-store/store'
import type { PegolottiService } from './index'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'

export function connectorSchedules(
  store: Pick<Store, 'listAutomations'>,
  id: PegolottiLiveSupplierId
) {
  return store
    .listAutomations()
    .filter(({ action }) => action?.kind === 'supplier-collection' && action.supplierId === id)
}

export function connectorScheduleIsBusy(
  store: Pick<Store, 'listAutomationRuns'>,
  ids: readonly string[]
): boolean {
  return ids.some((id) =>
    store.listAutomationRuns(id).some((run) => !isFinalAutomationRunStatus(run.status))
  )
}

export function pauseConnectorSchedules(
  store: Store,
  ids: readonly PegolottiLiveSupplierId[]
): boolean {
  let changed = false
  const unavailable = new Set(ids)
  for (const { id, enabled, action } of store.listAutomations()) {
    if (enabled && action?.kind === 'supplier-collection' && unavailable.has(action.supplierId)) {
      store.updateAutomation(id, { enabled: false })
      changed = true
    }
  }
  return changed
}

export async function resumeConnectorSchedules(
  store: Store,
  service: PegolottiService,
  id: PegolottiConnectorId,
  registry: PegolottiConnectorActivationStore,
  current: () => boolean
): Promise<boolean> {
  const delivery = await registry.activeDelivery(id)
  if (!current() || !delivery) {
    return false
  }
  const origin = delivery.manifest.origin
  const pending = await registry.readSchedulePause(origin)
  if (!pending) {
    return false
  }
  let changed = false
  for (const automation of connectorSchedules(store, id)) {
    const supported =
      automation.action?.kind === 'supplier-collection' &&
      (automation.action.scope === 'promotions'
        ? service.commerce.promotions?.supports(id)
        : service.supportsSupplierCollection(id))
    if (supported && !automation.enabled && pending.automationIds.includes(automation.id)) {
      store.updateAutomation(automation.id, { enabled: true })
      changed = true
    }
  }
  if (changed) {
    await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
  }
  if (current() && (await registry.activeDelivery(id))?.dispatchId === delivery.dispatchId) {
    await registry.completeScheduleResume(origin, pending.dispatchId)
  }
  return changed
}
