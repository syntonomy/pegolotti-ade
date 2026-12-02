import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { RestaurantStore } from './restaurant-store'
import { initializeRestaurantStoreSchema } from './restaurant-store-schema'
import { initializeSupplierInvoiceAnalysisSchema } from './supplier-invoice-analysis-store'
import { initializeSupplierOrderSchema } from './supplier-orders'
import { initializeSupplierSchema } from './supplier-schema'

it('shows one product with its documented pack sizes after purchase reconciliation', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    initializeSupplierOrderSchema(db)
    initializeSupplierInvoiceAnalysisSchema(db, [])
    initializeRestaurantStoreSchema(db)
    db.exec(`
      INSERT INTO suppliers (id) VALUES ('metro');
      INSERT INTO restaurantProducts (id, name, searchName, unit, createdAt, nameOrigin) VALUES
        ('small', 'Poivre noir moulu 500 g', 'poivre noir moulu 500 g', 'kg', '2026-11-01', 'purchase'),
        ('large', 'Poivre noir moulu 1 kg', 'poivre noir moulu 1 kg', 'kg', '2026-11-02', 'purchase'),
        ('whole', 'Poivre noir entier 1 kg', 'poivre noir entier 1 kg', 'kg', '2026-11-01', 'purchase'),
        ('different-brand', 'Arando Poivre noir moulu 2 kg', 'arando poivre noir moulu 2 kg', 'kg', '2026-11-01', 'purchase');
    `)
    const link = db.prepare(`
      INSERT INTO restaurantProductOffers
        (id, productId, supplierId, supplierProductId, kind, quantityPerPack, linkedAt, offerWhenLinked)
      VALUES (?, ?, 'metro', ?, 'exact', ?, '2026-11-02', ?)
    `)
    for (const [productId, supplierProductId, name, packaging, quantity, brand] of [
      ['small', 'pack-500', 'Provence Poivre noir moulu 500 g', '500 g', 0.5, 'Provence'],
      ['large', 'pack-1000', 'Provence Poivre noir moulu 1 kg', '1 kg', 1, 'Provence'],
      ['whole', 'whole-1000', 'Poivre noir entier 1 kg', '1 kg', 1, 'Provence'],
      ['different-brand', 'ground-2000', 'Arando Poivre noir moulu 2 kg', '2 kg', 2, 'Arando']
    ] as const) {
      link.run(
        `link-${productId}`,
        productId,
        supplierProductId,
        quantity,
        JSON.stringify({
          id: supplierProductId,
          name,
          brand,
          supplierId: 'metro',
          reference: supplierProductId,
          category: 'Épicerie / Épices',
          packaging
        })
      )
    }
    db.exec(
      `INSERT INTO restaurantPurchaseProductKeys VALUES ('existing-purchase', 'large', 'metro')`
    )

    const store = new RestaurantStore(
      (run) => run(db),
      () => ['metro']
    )
    expect(
      store
        .listProducts()
        .map(({ id, name }) => [id, name])
        .sort()
    ).toEqual([
      ['different-brand', 'Arando Poivre noir moulu'],
      ['small', 'Provence Poivre noir moulu'],
      ['whole', 'Poivre noir entier']
    ])
    expect(store.listProducts('moulu 1 kg').map(({ id }) => id)).toEqual(['small'])
    expect(store.product('large')?.product.id).toBe('small')
    expect(
      store
        .product('small')
        ?.offers.map(({ supplierProductId, quantityPerPack }) => [
          supplierProductId,
          quantityPerPack
        ])
        .sort()
    ).toEqual([
      ['pack-1000', 1],
      ['pack-500', 0.5]
    ])
    expect(db.prepare('SELECT productId FROM restaurantPurchaseProductKeys').get()?.productId).toBe(
      'small'
    )
  } finally {
    db.close()
  }
})
