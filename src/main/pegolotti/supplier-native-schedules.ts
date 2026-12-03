import { isPegolottiConnectorId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { Store } from '../persistence/loading-store/store'
import type { PegolottiService } from './index'
import {
  bindNativeSupplierSchedules,
  migrateSupplierAutomation,
  provisionConnectedSupplierAutomation
} from './supplier-automation'
import {
  provisionSupplierPromotionAutomation,
  settleRecordedSupplierPromotionRuns
} from './supplier-promotion-automation'

export async function provisionLinkedSupplierSchedules(
  store: Store,
  service: PegolottiService,
  supplierId: PegolottiLiveSupplierId,
  isCurrent: () => boolean
): Promise<boolean> {
  if (!isCurrent()) {
    return false
  }
  const collection = await provisionConnectedSupplierAutomation(store, service, supplierId)
  if (!isCurrent()) {
    return false
  }
  const promotions = await provisionSupplierPromotionAutomation(store, service, supplierId)
  return isCurrent() && (collection || promotions)
}

export async function initializeSupplierNativeSchedules(
  store: Store,
  service: PegolottiService
): Promise<void> {
  service.pause()
  try {
    for (const id of service.liveSupplierIds()) {
      if (isPegolottiConnectorId(id) && !service.hasMigratedSupplierScheduler(id)) {
        continue
      }
      await migrateSupplierAutomation(store, service, id)
      await provisionSupplierPromotionAutomation(store, service, id)
      await settleRecordedSupplierPromotionRuns(store, service, id)
    }
  } finally {
    await bindNativeSupplierSchedules(service, store)
    await service.start()
  }
}
