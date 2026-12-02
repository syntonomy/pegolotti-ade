import {
  readReportedStockQuantity,
  readSupplierStockFlag,
  resolveSupplierStockEvidence
} from './supplier-stock-evidence'

export function readPrestaShopProductStock(product: Record<string, unknown>) {
  const quantity = readReportedStockQuantity(product.quantity)
  const stockQuantity = readReportedStockQuantity(product.stock_quantity)
  const reportedQuantity = quantity ?? stockQuantity
  const orderAllowed = readSupplierStockFlag(product.available_for_order)
  const stockEvidence = {
    reportedQuantity,
    orderAllowed,
    outOfStockOrderAllowed: readSupplierStockFlag(product.allow_oosp)
  }
  const hasEvidence = Object.values(stockEvidence).some((value) => value !== null)
  const conflicts = quantity !== null && stockQuantity !== null && quantity !== stockQuantity
  const guaranteesStock =
    !conflicts && orderAllowed === true && reportedQuantity !== null && reportedQuantity > 0
  const documentsStock =
    !conflicts &&
    (product.availability === 'available' || product.availability === 'last_remaining_items')
  const stock = resolveSupplierStockEvidence(
    hasEvidence ? stockEvidence : undefined,
    product.availability === 'unavailable'
      ? 'unavailable'
      : documentsStock || guaranteesStock
        ? 'available'
        : 'unknown',
    guaranteesStock ? reportedQuantity : null
  )
  if (readSupplierStockFlag(product.customization_required) === true) {
    return {
      availability: 'unavailable' as const,
      stockPacks: 0,
      ...(hasEvidence && { stockEvidence })
    }
  }
  return { ...stock, ...(hasEvidence && { stockEvidence }) }
}
