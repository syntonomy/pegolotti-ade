import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { SupplierOrder } from './supplier-adapter'
import { forgetCancelledPortalOrder } from './supplier-orders'

// Longer than the longest pass, which a safety bound ends after 12 hours.
const keepMs = 24 * 60 * 60_000

// Drafts the owner cancelled from the cart while a pass may already have read them as pending.
export class SupplierCancelledDrafts {
  private readonly drafts = new Map<PegolottiSupplierId, Map<string, number>>()

  constructor(private readonly withDatabase: <T>(operation: (db: Database) => T) => T) {}

  // Returns whether a stored pending order was removed.
  forget(supplierId: PegolottiSupplierId, accountKey: string, orderId: string): boolean {
    const removed = this.withDatabase((db) =>
      forgetCancelledPortalOrder(db, supplierId, accountKey, orderId)
    )
    this.record(supplierId, orderId)
    return removed
  }

  private record(supplierId: PegolottiSupplierId, orderId: string, now = Date.now()): void {
    const drafts = this.drafts.get(supplierId) ?? new Map<string, number>()
    for (const [id, cancelledAt] of drafts) {
      if (cancelledAt < now - keepMs) {
        drafts.delete(id)
      }
    }
    this.drafts.set(supplierId, drafts.set(orderId, now))
  }

  read(supplierId: PegolottiSupplierId): ReadonlyMap<string, number> | undefined {
    return this.drafts.get(supplierId)
  }
}

// A pass that started before the owner cancelled a draft must not bring it back as pending.
export function withoutCancelledDrafts(
  orders: readonly SupplierOrder[],
  cancelled: ReadonlyMap<string, number> | undefined,
  passStartedAt: number
): readonly SupplierOrder[] {
  if (!cancelled?.size) {
    return orders
  }
  return orders.filter((order) => {
    const cancelledAt = cancelled.get(order.id)
    return (
      cancelledAt === undefined ||
      order.status !== 'En attente' ||
      (order.source ?? 'portal') !== 'portal' ||
      cancelledAt < passStartedAt
    )
  })
}
