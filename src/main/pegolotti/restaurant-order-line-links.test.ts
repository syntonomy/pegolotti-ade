import { expect, it, vi } from 'vitest'
import type { PegolottiOrderLine } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import { initializeRestaurantStoreSchema, RestaurantStore } from './restaurant-store'
import { initializeSupplierInvoiceAnalysisSchema } from './supplier-invoice-analysis-store'
import { initializeSupplierOrderSchema, writeSupplierOrders } from './supplier-orders'
import { initializeSupplierSchema } from './supplier-schema'

it('keeps reconciled purchases on their original offer after it becomes an alternative', () => {
  const db = new Database(':memory:')
  const supplier = 'halal-food-service'
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(2026, 9, 1, 12))
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    initializeRestaurantStoreSchema(db)
    db.prepare('INSERT INTO suppliers (id) VALUES (?)').run(supplier)
    const name = 'Yaourt nature 6x500g'
    const catalogue = {
      id: 'pack',
      supplierId: supplier,
      reference: 'SKU',
      name,
      packaging: '6 × 500 g'
    }
    db.prepare(`
      INSERT INTO supplierCatalogueProducts (supplierId, id, scanId, label, keywords, document)
      VALUES (?, 'pack', 'test', ?, ?, ?)
    `).run(supplier, name, name, JSON.stringify(catalogue))
    const store = new RestaurantStore(
      (work) => work(db),
      () => [supplier]
    )
    const product = store.createProduct({ name: 'Yaourt de recette', unit: 'piece' })
    const otherProduct = store.createProduct({ name: 'Autre yaourt de recette', unit: 'piece' })
    const input = {
      productId: product.id,
      supplierId: supplier,
      supplierProductId: 'pack',
      kind: 'exact',
      quantityPerPack: 6
    } as const
    const [original] = store.linkOffer(input).offers
    const line: PegolottiOrderLine = {
      name,
      reference: 'SKU',
      quantity: 2,
      unitPriceCents: 400,
      totalCents: 800,
      taxBasis: 'HT'
    }
    const purchase = (id: string, orderedOn: string, lines = [line]) => ({
      id,
      reference: id,
      orderedOn,
      status: 'Livré',
      totalCents: 800,
      currency: 'EUR' as const,
      detailsStatus: 'available' as const,
      lines
    })
    writeSupplierOrders(db, supplier, [
      purchase('unchanged', '2026-10-02'),
      purchase('corrected', '2026-10-03'),
      purchase('future', '2026-10-15')
    ])
    const find = db.prepare(
      'SELECT productId, offerLinkId, storeQuantity FROM restaurantOrderLineLinks WHERE orderId = ?'
    )
    store.reconcilePurchases()
    expect(find.get('unchanged')).toEqual({
      productId: product.id,
      offerLinkId: original!.id,
      storeQuantity: 12
    })

    vi.setSystemTime(new Date(2026, 9, 10, 12))
    const [alternative] = store.linkOffer({ ...input, kind: 'alternative' }).offers
    writeSupplierOrders(db, supplier, [
      purchase('corrected', '2026-10-03', [{ ...line, quantity: 1 }])
    ])
    store.reconcilePurchases()
    store.invalidatePurchases()
    store.reconcilePurchases()
    expect(find.get('unchanged')).toEqual({
      productId: product.id,
      offerLinkId: original!.id,
      storeQuantity: 12
    })
    expect(find.get('corrected')).toEqual({
      productId: product.id,
      offerLinkId: null,
      storeQuantity: null
    })
    expect(find.get('future')).toEqual({
      productId: product.id,
      offerLinkId: alternative!.id,
      storeQuantity: 12
    })

    vi.setSystemTime(new Date(2026, 9, 12, 12))
    const [reassigned] = store.linkOffer({ ...input, productId: otherProduct.id }).offers
    store.reconcilePurchases()
    expect(find.get('unchanged')).toEqual({
      productId: otherProduct.id,
      offerLinkId: reassigned!.id,
      storeQuantity: 12
    })
  } finally {
    vi.useRealTimers()
    db.close()
  }
})

it('drops a pending portal cart whose lines have no quantity, with its line links', () => {
  const db = new Database(':memory:')
  const supplier = 'khadispal'
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    initializeRestaurantStoreSchema(db)
    db.prepare('INSERT INTO suppliers (id) VALUES (?)').run(supplier)
    const store = new RestaurantStore(
      (work) => work(db),
      () => [supplier]
    )
    const pending = (quantity: number) => ({
      id: 'CM081634',
      reference: 'CM081634',
      orderedOn: '2026-12-10',
      status: 'En attente',
      totalCents: null,
      currency: 'EUR' as const,
      detailsStatus: 'available' as const,
      source: 'portal' as const,
      lines: [
        {
          name: 'CRISTALINE CASSIS POMME FRAMB PET 50CL X24',
          reference: null,
          quantity,
          unitPriceCents: quantity ? 449 : null,
          totalCents: quantity * 449,
          taxBasis: 'HT' as const
        }
      ]
    })
    const count = (table: string) =>
      db.prepare(`SELECT COUNT(*) AS rows FROM ${table} WHERE orderId = 'CM081634'`).get()
    writeSupplierOrders(db, supplier, [pending(2)])
    store.reconcilePurchases()
    expect(count('restaurantOrderLineLinks')).toEqual({ rows: 1 })

    writeSupplierOrders(db, supplier, [pending(0)])
    store.invalidatePurchases()
    store.reconcilePurchases()
    expect(db.prepare('SELECT COUNT(*) AS rows FROM supplierOrders').get()).toEqual({ rows: 0 })
    expect(count('restaurantOrderLineLinks')).toEqual({ rows: 0 })
  } finally {
    db.close()
  }
})
