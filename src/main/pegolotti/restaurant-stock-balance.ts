import * as z from 'zod'
import { stockQuantity } from '../../../vendor/pegolotti-gpt/commercial/product-stock.mjs'
import type Database from '../sqlite/sync-database'

const stockBalanceRow = z.object({
  productId: z.string(),
  name: z.string(),
  unit: z.enum(['kg', 'l', 'piece']),
  createdAt: z.string(),
  identity: z.hash('sha256'),
  inventoryQuantity: z.number().nullable(),
  inventoryAt: z.iso.datetime().nullable(),
  inventoryRevision: z.int().positive().nullable(),
  movement: z.number(),
  consumed: z.number(),
  lost: z.number(),
  lastMovementAt: z.iso.datetime(),
  revision: z.int().positive()
})

export function readRestaurantStockBalances(db: Database, productId?: string) {
  const rows = db
    .prepare(`WITH scoped AS (
      SELECT productId, identity, commandId, revision, kind, occurredAt,
             quantityMicros, deltaMicros, correctsEventId
      FROM restaurantStockEvents
      ${productId === undefined ? '' : 'WHERE productId = ?'}
    ), anchors AS (
      SELECT productId, identity, quantityMicros, occurredAt, revision,
        ROW_NUMBER() OVER (PARTITION BY productId, identity ORDER BY occurredAt DESC, revision DESC) AS rank
      FROM scoped WHERE kind = 'inventory'
    )
    SELECT e.productId, item.name, item.unit, item.createdAt, e.identity,
      a.quantityMicros AS inventoryQuantity, a.occurredAt AS inventoryAt,
      a.revision AS inventoryRevision, MAX(e.occurredAt) AS lastMovementAt, MAX(e.revision) AS revision,
      SUM(CASE WHEN e.kind = 'consumption' THEN e.quantityMicros
        WHEN e.kind = 'correction' AND p.kind = 'consumption' THEN -e.deltaMicros ELSE 0 END) AS consumed,
      SUM(CASE WHEN e.kind = 'loss' THEN e.quantityMicros
        WHEN e.kind = 'correction' AND p.kind = 'loss' THEN -e.deltaMicros ELSE 0 END) AS lost,
      SUM(CASE WHEN a.occurredAt IS NOT NULL AND
        (e.occurredAt > a.occurredAt OR
          (e.occurredAt = a.occurredAt AND COALESCE(p.revision, e.revision) > a.revision))
        THEN e.deltaMicros ELSE 0 END) AS movement
    FROM scoped e LEFT JOIN scoped p ON p.commandId = e.correctsEventId
    LEFT JOIN anchors a ON a.productId = e.productId AND a.identity = e.identity AND a.rank = 1
    JOIN restaurantProducts item ON item.id = e.productId
    GROUP BY e.productId, e.identity ORDER BY item.searchName`)
    .all(...(productId === undefined ? [] : [productId]))
  return z
    .array(stockBalanceRow)
    .parse(rows)
    .map((row) => {
      const quantity =
        row.inventoryQuantity === null ? null : stockQuantity(row.inventoryQuantity + row.movement)
      return {
        productId: row.productId,
        name: row.name,
        unit: row.unit,
        createdAt: row.createdAt,
        identity: row.identity,
        quantity: quantity !== null && quantity >= 0 ? quantity : null,
        status:
          row.inventoryQuantity === null
            ? ('no_inventory' as const)
            : quantity !== null && quantity >= 0
              ? ('known' as const)
              : ('invalid_balance' as const),
        consumed: stockQuantity(row.consumed),
        lost: stockQuantity(row.lost),
        inventoryRevision: row.inventoryRevision,
        inventoryAt: row.inventoryAt,
        lastMovementAt: row.lastMovementAt,
        revision: row.revision
      }
    })
}
