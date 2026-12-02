import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import type { SupplierOrder } from './supplier-adapter'
import { readOrderCatalogueMatchEvidence } from './supplier-order-catalogue'
import { initializeSupplierSchema } from './supplier-schema'
import {
  initializeSupplierOrderSchema,
  readSupplierOrders,
  writeSupplierOrders
} from './supplier-orders'

// Pegolotti L2 startup regression: sorting truncated matches made absent references/GTINs scan METRO’s entire catalogue for each historical order line.
it('seeks the full reference and GTIN keys when matching a large history', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    db.exec(`
      INSERT INTO suppliers (id) VALUES ('metro');
      WITH RECURSIVE seed(id) AS (VALUES (1) UNION ALL SELECT id + 1 FROM seed WHERE id < 25269)
      INSERT INTO supplierCatalogueProducts (supplierId, id, scanId, label, keywords, document)
      SELECT 'metro', 'product-' || id, 'test-scan', 'produit ' || id, '',
        json_object('name', 'Produit ' || id, 'reference', 'REF-' || id)
      FROM seed;
      WITH RECURSIVE seed(id) AS (VALUES (1) UNION ALL SELECT id + 1 FROM seed WHERE id < 25269)
      INSERT INTO supplierCatalogueGtins (supplierId, productId, gtin)
      SELECT 'metro', 'product-' || id, printf('%014d', id) FROM seed;
    `)

    const prepare = vi.spyOn(db, 'prepare')
    readOrderCatalogueMatchEvidence(db)
    const sql = prepare.mock.calls.map(([statement]) => statement)
    prepare.mockRestore()
    const reference = sql.find((statement) => statement.includes('upper(trim(?))'))
    const gtin = sql.find((statement) => statement.includes('code.gtin = ?'))
    const plan = (statement: string | undefined, value: string) => {
      if (!statement) {
        throw new Error('The matcher did not prepare the catalogue lookup')
      }
      return db
        .prepare(`EXPLAIN QUERY PLAN ${statement}`)
        .all('metro', value)
        .map(({ detail }) => detail)
        .join('\n')
    }
    expect(plan(reference, 'absent-reference')).toMatch(/SEARCH .*\(supplierId=\? AND <expr>=\?\)/)
    expect(plan(gtin, '99999999999999')).toMatch(
      /SEARCH .*\((?:gtin=\? AND supplierId=\?|supplierId=\? AND gtin=\?)\)/
    )

    const line = {
      name: 'Ancienne référence',
      quantity: 1,
      unitPriceCents: 117,
      totalCents: 117,
      taxBasis: 'HT' as const
    }
    const orders: SupplierOrder[] = Array.from({ length: 320 }, (_, orderIndex) => ({
      id: `history-${orderIndex}`,
      reference: `EX-${orderIndex}`,
      orderedOn: '2026-10-22',
      status: null,
      totalCents: 1170,
      currency: 'EUR',
      detailsStatus: 'available',
      lines: Array.from({ length: 10 }, (_, lineIndex) => ({
        ...line,
        reference: `absent-${orderIndex}-${lineIndex}`,
        gtin: String(100_000 + orderIndex * 10 + lineIndex).padStart(14, '0')
      }))
    }))
    orders[0]!.lines[0] = { ...line, reference: 'ref-25269' }
    orders[0]!.lines[1] = { ...line, reference: 'absent-reference', gtin: '00000000025268' }
    writeSupplierOrders(db, 'metro', orders)

    const known = readSupplierOrders(db, ['metro']).find(({ id }) => id === 'history-0')
    expect(known?.lines.slice(0, 3).map(({ catalogueMatch }) => catalogueMatch)).toEqual([
      { status: 'matched', productId: 'product-25269', productName: 'Produit 25269' },
      { status: 'matched', productId: 'product-25268', productName: 'Produit 25268' },
      { status: 'unmatched' }
    ])
  } finally {
    db.close()
  }
})
