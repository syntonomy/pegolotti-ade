import type {
  SupplierStorageClient,
  SupplierDatabaseRemote
} from './database-worker/supplier-storage-client'
import type { SupplierCatalogueSourceStatus } from './supplier-catalogue-source-evidence'
import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueState } from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter } from './supplier-adapter'

export function supplierCatalogueImportStatus(
  status: PegolottiCatalogueState['status'],
  importing: boolean
): PegolottiCatalogueState['status'] {
  return status === 'running' && !importing ? 'paused' : status
}

export async function supplierCatalogueState(
  supplierId: PegolottiLiveSupplierId,
  supplier: SupplierAdapter,
  products: SupplierCatalogueProducts,
  importing: boolean,
  promotions?: SupplierPromotionStorage
): Promise<PegolottiCatalogueState> {
  const { failureReason, ...saved } = await products.progress(
    supplierId,
    supplier.catalogueSourceVersion
  )
  const status = supplierCatalogueImportStatus(saved.status, importing)
  const promotionCheck = supplier.promotions
    ? ((await promotions?.latest(supplierId)) ?? null)
    : null
  const currentPromotionCheck =
    promotionCheck?.status === 'done' &&
    (saved.status === 'idle' ||
      (saved.updatedAt !== null &&
        Date.parse(promotionCheck.checkedAt) >= Date.parse(saved.updatedAt)))
  return {
    ...saved,
    // A running reading keeps its interruption marker only for a restart, never for display.
    ...(failureReason && status !== 'running' && { failureReason }),
    supplierId,
    status,
    importAvailable: Boolean(supplier.catalogue),
    cartAvailable: Boolean(supplier.cart),
    canChangeVariant: supplier.cart?.canChangeVariant === true,
    ...(supplier.readDispatchOffer &&
      !supplier.connectorArchived && { liveOfferAvailable: true as const }),
    ...(supplier.promotions ? { promotionCheck } : {}),
    promotionCoverage:
      supplier.catalogueMetadata?.promotions === 'product-indicator'
        ? currentPromotionCheck && promotionCheck.coverage
          ? promotionCheck.coverage
          : saved.count > 0
            ? 'partial'
            : 'unknown'
        : 'unavailable'
  }
}

export type SupplierCatalogueProducts = AwaitableDatabaseMethods<
  Omit<SupplierStorageClient['catalogueProducts'], 'sourceStatus'>
> & {
  sourceStatus(
    supplierId: PegolottiLiveSupplierId,
    accountKey: string
  ): SupplierCatalogueSourceStatus
}
type SupplierPromotionStorage = AwaitableDatabaseMethods<SupplierDatabaseRemote<'promotions'>>
