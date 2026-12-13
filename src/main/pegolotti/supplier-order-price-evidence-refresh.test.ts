import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { initializeSupplierOrderSchema, writeSupplierOrders } from './supplier-orders'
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

it('stops rereading an order whose reread still lacks a unit price', () => {
  const db = store([
    ['priced', '2026-03-04', { taxBasis: 'HT' }],
    ['credit', '2026-01-02', { taxBasis: 'HT', unitPriceCents: null, totalCents: -200 }]
  ])
  writeSupplierOrders(db, supplierId, [
    {
      id: 'credit',
      reference: 'credit',
      orderedOn: '2026-01-02',
      status: null,
      totalCents: -200,
      currency: 'EUR',
      detailsStatus: 'available',
      lines: [
        {
          name: 'Avoir',
          reference: null,
          quantity: 1,
          unitPriceCents: null,
          totalCents: -200,
          taxBasis: 'HT'
        }
      ]
    }
  ])

  expect([...settledPortalOrderDetails(db, supplierId)].sort()).toEqual(['credit', 'priced'])
})
