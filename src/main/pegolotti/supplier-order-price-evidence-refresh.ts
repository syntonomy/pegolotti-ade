import type Database from '../sqlite/sync-database'
import { supplierOrderLineSchema } from './supplier-orders'

function priceEvidence(linesJson: unknown): 'none' | 'complete' | 'missing' {
  let lines: unknown
  try {
    lines = typeof linesJson === 'string' ? JSON.parse(linesJson) : null
  } catch {
    return 'none'
  }
  const priced = (Array.isArray(lines) ? lines : []).flatMap((raw) => {
    const line = supplierOrderLineSchema.safeParse(raw)
    return line.success && line.data.totalCents !== null ? [line.data] : []
  })
  if (!priced.length) {
    return 'none'
  }
  return priced.some(
    (line) =>
      line.taxBasis === null ||
      (!!line.quantity && line.unitPriceCents === null && line.unitPriceDecimal === undefined)
  )
    ? 'missing'
    : 'complete'
}

// Orders read before their portal's tax basis or unit price was understood are read again: all once a newer read proves the portal shows it, else only the latest as a probe.
export function settledPortalOrderDetails(db: Database, supplierId: string): Set<string> {
  const orders = db
    .prepare(`SELECT id, linesJson FROM supplierOrders
      WHERE supplierId = ? AND source = 'portal' AND detailsStatus = 'available'
      ORDER BY orderedOn DESC, id DESC`)
    .all(supplierId)
    .map((row) => ({ id: String(row.id), evidence: priceEvidence(row.linesJson) }))
  const missing = orders.filter(({ evidence }) => evidence === 'missing')
  const proven = orders.some(({ evidence }) => evidence === 'complete')
  const reread = new Set((proven ? missing : missing.slice(0, 1)).map(({ id }) => id))
  return new Set(orders.flatMap(({ id }) => (reread.has(id) ? [] : [id])))
}
