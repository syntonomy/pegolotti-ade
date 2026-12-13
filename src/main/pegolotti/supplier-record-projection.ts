import {
  isPegolottiLiveSupplierId,
  type PegolottiSupplier,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type { PegolottiSupplierPortalBusy } from '../../shared/pegolotti-supplier-collection-activity'
import type { SupplierAdapter } from './supplier-adapter'
import type { SupplierServiceRuntime } from './supplier-service-runtime'

export async function readSupplierPortalBusy(
  id: PegolottiSupplierId,
  { collections, commerce, connections }: SupplierServiceRuntime
): Promise<PegolottiSupplierPortalBusy | undefined> {
  const collection = collections.activeWork(id)
  if (collection) {
    return { kind: collection.kind }
  }
  if (isPegolottiLiveSupplierId(id) && commerce.isBusy(id)) {
    if (commerce.catalogueRunning(id)) {
      const { inspectedCount, expectedCount, progressUnit } =
        await commerce.catalogueImportActivity(id)
      return {
        kind: 'catalogue',
        progress: { count: inspectedCount, total: expectedCount, unit: progressUnit }
      }
    }
    return { kind: commerce.promotions?.isRunning(id) ? 'promotions' : 'cart' }
  }
  return connections.isChecking(id) ? { kind: 'connection' } : undefined
}

export async function projectSupplierConnection(
  supplier: PegolottiSupplier,
  adapter: SupplierAdapter,
  runtime: SupplierServiceRuntime
): Promise<PegolottiSupplier> {
  const schedule = runtime.nativeSchedules.get(supplier.id)?.()
  const connected = await runtime.connections.withState(supplier, adapter, schedule)
  const portalBusy = await readSupplierPortalBusy(supplier.id, runtime)
  return {
    ...connected,
    ...(typeof adapter.collect === 'function' && { automaticCollection: true as const }),
    ...(portalBusy && { portalBusy })
  }
}
