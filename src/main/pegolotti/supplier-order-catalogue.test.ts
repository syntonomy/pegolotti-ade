import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import type { SupplierOrder } from './supplier-adapter'
import {
  initializeSupplierCatalogueProducts,
  SupplierCatalogueProducts
} from './supplier-catalogue-products'
import { initializeSupplierSchema } from './supplier-schema'
import {
  initializeSupplierOrderSchema,
  readSupplierOrders,
  writeSupplierOrders
} from './supplier-orders'

it('links historical lines only to unique exact evidence in the same supplier catalogue', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    db.exec("INSERT INTO suppliers (id) VALUES ('bullays'), ('halal-food-service')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const line = {
      name: 'Moutarde',
      reference: 'M-1',
      quantity: 1,
      unitPriceCents: 230,
      totalCents: 230,
      taxBasis: 'HT' as const
    }
    const order: SupplierOrder = {
      id: 'purchase-11',
      reference: 'TX11',
      orderedOn: '2026-10-20',
      status: null,
      totalCents: 920,
      currency: 'EUR',
      detailsStatus: 'available',
      lines: [
        line,
        { ...line, name: 'Crème entière', reference: null },
        { ...line, name: 'Levure', reference: 'L-2' },
        { ...line, name: 'Moutarde', reference: 'OTHER' }
      ]
    }
    writeSupplierOrders(db, 'bullays', [order])
    expect(
      readSupplierOrders(db, ['bullays'])[0]?.lines.map((item) => item.catalogueMatch)
    ).toEqual([
      { status: 'unmatched' },
      { status: 'unmatched' },
      { status: 'unmatched' },
      { status: 'unmatched' }
    ])

    const { scanId } = catalogue.begin('bullays')
    catalogue.commitPage('bullays', scanId, {
      nextCursor: null,
      products: [
        { id: '101', name: 'Moutarde', reference: 'm-1' },
        { id: '102', name: 'Creme entière' },
        { id: '103', name: 'Levure sèche', reference: 'L-2' },
        { id: '104', name: 'Levure fraîche', reference: 'L-2' }
      ]
    })
    const foreign = catalogue.begin('halal-food-service')
    catalogue.commitPage('halal-food-service', foreign.scanId, {
      nextCursor: null,
      products: [{ id: '201', name: 'Moutarde', reference: 'OTHER' }]
    })

    expect(
      readSupplierOrders(db, ['bullays'])[0]?.lines.map((item) => item.catalogueMatch)
    ).toEqual([
      { status: 'matched', productId: '101', productName: 'Moutarde' },
      { status: 'matched', productId: '102', productName: 'Creme entière' },
      { status: 'ambiguous' },
      { status: 'unmatched' }
    ])
  } finally {
    db.close()
  }
})

it('backfills METRO GTINs and rejects conflicting exact references', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    db.exec("INSERT INTO suppliers (id) VALUES ('metro')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const { scanId } = catalogue.begin('metro')
    catalogue.commitPage('metro', scanId, {
      nextCursor: null,
      products: [
        {
          id: 'mt-101',
          name: 'Pâte',
          reference: '205',
          attributes: [{ name: 'GTIN', value: '3017620422003, 1234567890128' }]
        },
        { id: 'mt-102', name: 'Farine', reference: '206' }
      ]
    })
    db.exec('DROP TABLE supplierCatalogueGtins')
    initializeSupplierCatalogueProducts(db)
    const line = {
      name: 'Pâte achetée',
      reference: '0045123',
      gtin: '03017620422003',
      quantity: 1,
      unitPriceCents: 117,
      totalCents: 117,
      taxBasis: 'HT' as const
    }
    writeSupplierOrders(db, 'metro', [
      {
        id: 'invoice-11',
        reference: 'C11',
        orderedOn: '2026-10-22',
        status: null,
        totalCents: 351,
        currency: 'EUR',
        detailsStatus: 'available',
        source: 'invoice',
        lines: [line, { ...line, reference: '206' }, { ...line, gtin: '01234567890128' }]
      }
    ])
    expect(readSupplierOrders(db, ['metro'])[0]?.lines.map((item) => item.catalogueMatch)).toEqual([
      { status: 'matched', productId: 'mt-101', productName: 'Pâte' },
      { status: 'ambiguous' },
      { status: 'matched', productId: 'mt-101', productName: 'Pâte' }
    ])
  } finally {
    db.close()
  }
})

it('links a Halal Food Service gift reference only when the full promotion agrees', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    db.exec("INSERT INTO suppliers (id) VALUES ('halal-food-service')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const { scanId } = catalogue.begin('halal-food-service')
    catalogue.commitPage('halal-food-service', scanId, {
      nextCursor: null,
      products: [
        { id: 'hfs-11:0', name: 'Jus de fruits', reference: 'JF-11' },
        { id: 'hfs-12:4', name: 'Jus de légumes', reference: 'JL-12', variantGroupId: '12' }
      ]
    })
    const line = {
      name: 'Jus de fruits 3+1 OFFERT',
      reference: 'JF-11#3F1',
      quantity: 2,
      unitPriceCents: 230,
      totalCents: 460,
      taxBasis: 'HT' as const
    }
    writeSupplierOrders(db, 'halal-food-service', [
      {
        id: 'hfs-11',
        reference: 'H11',
        orderedOn: '2026-10-22',
        status: null,
        totalCents: 1380,
        currency: 'EUR',
        detailsStatus: 'available',
        source: 'portal',
        lines: [
          line,
          { ...line, name: 'Jus de fruits 3+2 OFFERTS' },
          { ...line, reference: 'JL-12#3F1', name: 'Jus de légumes 3+1 OFFERT' }
        ]
      }
    ])
    const [order] = readSupplierOrders(db, ['halal-food-service'])
    expect(order?.lines[0]?.reference).toBe('JF-11#3F1')
    expect(order?.lines.map((item) => item.catalogueMatch)).toEqual([
      { status: 'matched', productId: 'hfs-11:0', productName: 'Jus de fruits' },
      { status: 'unmatched' },
      { status: 'unmatched' }
    ])
  } finally {
    db.close()
  }
})
