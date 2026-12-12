import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { initializeSupplierOrderSchema } from './supplier-orders'
import { settledPortalOrderDetails } from './supplier-order-price-evidence-refresh'
import { initializeSupplierSchema } from './supplier-schema'

const supplierId = 'connector-0123456789abcdef'

function store(orders: [id: string, orderedOn: string, line: Record<string, unknown>][]) {
  const db = new Database(':memory:')
  initializeSupplierSchema(db)
  initializeSupplierOrderSchema(db)
  db.prepare('INSERT INTO suppliers (id) VALUES (?)').run(supplierId)
  const insert = db.prepare(`INSERT INTO supplierOrders
    (supplierId, id, reference, orderedOn, detailsStatus, linesJson, source)
    VALUES (?, ?, ?, ?, 'available', ?, 'portal')`)
  for (const [id, orderedOn, line] of orders) {
    insert.run(
      supplierId,
      id,
      id,
      orderedOn,
      JSON.stringify([
        {
          name: 'Pain',
          reference: null,
          quantity: 3,
          unitPriceCents: 449,
          totalCents: 1347,
          ...line
        }
      ])
    )
  }
  return db
}

it('probes only the latest order whose tax basis is unknown until a read proves the portal shows it', () => {
  const unknown = { taxBasis: null }
  const db = store([
    ['old', '2026-01-02', unknown],
    ['latest', '2026-03-04', unknown],
    ['middle', '2026-02-03', unknown]
  ])

  expect([...settledPortalOrderDetails(db, supplierId)].sort()).toEqual(['middle', 'old'])

  db.prepare(`UPDATE supplierOrders SET linesJson = ? WHERE id = 'latest'`).run(
    JSON.stringify([
      {
        name: 'Pain',
        reference: null,
        quantity: 3,
        unitPriceCents: 449,
        totalCents: 1347,
        taxBasis: 'HT'
      }
    ])
  )

  expect([...settledPortalOrderDetails(db, supplierId)]).toEqual(['latest'])
})

it('rereads orders stored without the unit price their line total implies', () => {
  const db = store([
    ['priced', '2026-03-04', { taxBasis: 'HT' }],
    ['unpriced', '2026-01-02', { taxBasis: 'HT', unitPriceCents: null }]
  ])

  expect([...settledPortalOrderDetails(db, supplierId)]).toEqual(['priced'])
})
