import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'

type ReviewSupplierReader = {
  liveSupplierIds: () => readonly PegolottiLiveSupplierId[]
  restaurantStore: {
    productReview: {
      historicalSuppliers: () =>
        | readonly PegolottiLiveSupplierId[]
        | Promise<readonly PegolottiLiveSupplierId[]>
    }
  }
}

export async function readProductReviewSupplierScope(
  service: ReviewSupplierReader,
  canRead: (supplier: PegolottiLiveSupplierId) => boolean
) {
  const catalogueSuppliers = service.liveSupplierIds().filter((id) => canRead(id))
  const historical = await service.restaurantStore.productReview.historicalSuppliers()
  const localSuppliers = [...new Set(historical)].filter((id) => canRead(id)).sort()
  return { localSuppliers, catalogueSuppliers }
}
