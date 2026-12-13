import {
  isPegolottiConnectorId,
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type { Store } from '../persistence/loading-store/store'
import type { PegolottiService } from './index'
import { resumeConnectorSchedules } from './connector-native-schedules'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import { provisionLinkedSupplierSchedules } from './supplier-native-schedules'

export type SupplierConnectionLease = {
  service: PegolottiService
  updatingSchedules: Set<PegolottiLiveSupplierId>
}

/** Resumes paused connector schedules and provisions the daily collection once a supplier connects. */
export async function provisionSupplierConnectionSchedules(input: {
  store: Store
  lease: SupplierConnectionLease
  supplierId: PegolottiSupplierId
  connectors: () => PegolottiConnectorActivationStore
  isLeaseCurrent: () => boolean
  onChanged: () => void
}): Promise<void> {
  const { store, lease, supplierId } = input
  if (!isPegolottiLiveSupplierId(supplierId) || lease.updatingSchedules.has(supplierId)) {
    return
  }
  const { service, updatingSchedules } = lease
  const current = () => input.isLeaseCurrent() && service.liveSupplierIds().includes(supplierId)
  updatingSchedules.add(supplierId)
  try {
    const resumed = isPegolottiConnectorId(supplierId)
      ? await resumeConnectorSchedules(store, service, supplierId, input.connectors(), current)
      : false
    const provisioned = await provisionLinkedSupplierSchedules(store, service, supplierId, current)
    if (current() && (resumed || provisioned)) {
      input.onChanged()
    }
  } finally {
    updatingSchedules.delete(supplierId)
  }
}
