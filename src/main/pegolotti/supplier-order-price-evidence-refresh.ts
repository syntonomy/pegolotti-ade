import type Database from '../sqlite/sync-database'
import { supplierOrderLineSchema, supplierOrderPriceEvidenceRevision } from './supplier-order-lines'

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

// Orders read before their portal's tax basis or unit price was understood are read again once: all once a read proves the portal shows it, else only the latest as a probe.
export function settledPortalOrderDetails(db: Database, supplierId: string): Set<string> {
  const orders = db
    .prepare(`SELECT id, linesJson, priceEvidenceRevision FROM supplierOrders
      WHERE supplierId = ? AND source = 'portal' AND detailsStatus = 'available'
      ORDER BY orderedOn DESC, id DESC`)
    .all(supplierId)
    .map((row) => ({
      id: String(row.id),
      evidence: priceEvidence(row.linesJson),
      current: Number(row.priceEvidenceRevision) >= supplierOrderPriceEvidenceRevision
    }))
  const missing = orders.filter(({ evidence }) => evidence === 'missing')
  const proven = orders.some(({ evidence }) => evidence === 'complete')
  const reread = new Set(
    (proven ? missing : missing.slice(0, 1)).flatMap(({ id, current }) => (current ? [] : [id]))
  )
  return new Set(orders.flatMap(({ id }) => (reread.has(id) ? [] : [id])))
}
