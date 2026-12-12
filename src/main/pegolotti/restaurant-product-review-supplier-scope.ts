import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'

type SupplierList = readonly PegolottiLiveSupplierId[] | Promise<readonly PegolottiLiveSupplierId[]>

type ReviewSupplierReader = {
  liveSupplierIds: () => readonly PegolottiLiveSupplierId[]
  restaurantStore: {
    productReview: {
      historicalSuppliers: () => SupplierList
      cataloguedSuppliers: () => SupplierList
    }
  }
}

export async function readProductReviewSupplierScope(
  service: ReviewSupplierReader,
  canRead: (supplier: PegolottiLiveSupplierId) => boolean
) {
  const review = service.restaurantStore.productReview
  const [historical, catalogued] = await Promise.all([
    review.historicalSuppliers(),
    review.cataloguedSuppliers()
  ])
  const localSuppliers = [...new Set(historical)].filter((id) => canRead(id)).sort()
  // A held supplier's last imported catalogue still serves comparisons for products bought there.
  const catalogueSuppliers = [
    ...new Set([
      ...service.liveSupplierIds(),
      ...catalogued.filter((id) => localSuppliers.includes(id))
    ])
  ].filter((id) => canRead(id))
  return { localSuppliers, catalogueSuppliers }
}
