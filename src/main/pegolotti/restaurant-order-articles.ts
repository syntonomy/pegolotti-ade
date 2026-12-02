import { isPegolottiLiveSupplierId, type PegolottiOrder } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { readRestaurantOrderLineLinks } from './restaurant-order-line-links'
import { isSupplierMerchandiseLine } from './supplier-purchase-line'

export function attachRestaurantOrderArticles(
  db: Database,
  orders: PegolottiOrder[]
): PegolottiOrder[] {
  if (
    !orders.some(
      ({ supplierId, lines }) => isPegolottiLiveSupplierId(supplierId) && lines.length > 0
    )
  ) {
    return orders
  }
  const linkedPurchase = readRestaurantOrderLineLinks(db)
  return orders.map((order) => {
    const { supplierId, lines } = order
    if (!isPegolottiLiveSupplierId(supplierId) || !lines.length) {
      return order
    }
    return {
      ...order,
      lines: lines.map((line, index) => {
        if (!isSupplierMerchandiseLine(line.name)) {
          return { ...line, storeLink: { kind: 'non-merchandise' as const } }
        }
        const link = linkedPurchase(supplierId, order.id, index + 1, line)
        return link
          ? {
              ...line,
              storeLink: {
                kind: 'article' as const,
                productId: link.product.id,
                productName: link.product.name
              }
            }
          : line
      })
    }
  })
}
