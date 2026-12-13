import { expect, it } from 'vitest'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import type { SupplierCatalogueProduct } from './supplier-adapter'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { initializeSupplierSchema } from './supplier-schema'

it('scopes facets, totals and sorted pages to the supplier and filters across all products', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers (id) VALUES ('bullays'), ('metro')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    function save(supplierId: PegolottiLiveSupplierId, products: SupplierCatalogueProduct[]): void {
      const { scanId } = catalogue.begin(supplierId)
      catalogue.commitPage(supplierId, scanId, { products, nextCursor: null })
    }
    const flour = {
      category: 'Farines',
      brand: 'Maison',
      availability: 'available',
      promotion: 'active'
    } as const
    save('bullays', [
      { id: 'a', name: 'Amande', category: 'Épicerie', brand: 'Verger', amountCents: 200 },
      { ...flour, id: 'b', name: 'Farine ancienne', amountCents: 300 },
      { ...flour, id: 'c', name: 'Farine complète', amountCents: 100 },
      { ...flour, id: 'd', name: 'Farine sans prix' },
      { ...flour, id: 'e', name: 'Farine en rupture', availability: 'unavailable', amountCents: 2 },
      { ...flour, id: 'f', name: 'Farine sans promotion', promotion: 'inactive', amountCents: 1 }
    ])
    save('metro', [{ ...flour, id: 'g', name: 'Farine Metro', brand: 'Autre marque' }])

    const filters = {
      category: 'Farines',
      brand: 'Maison',
      availability: 'available',
      promotionOnly: true,
      sort: 'price-asc'
    } as const
    const first = catalogue.list('bullays', 'FARINE', 0, 1, filters)
    const next = catalogue.list('bullays', 'FARINE', 1, 3, filters)
    expect(first.total).toBe(3)
    expect(first.products.map(({ id }) => id)).toEqual(['c'])
    expect(next.products.map(({ id }) => id)).toEqual(['b', 'd'])
    expect(first.facets).toEqual({
      categories: ['Épicerie', 'Farines'],
      brands: ['Maison', 'Verger']
    })
  } finally {
    db.close()
  }
})

it('retains the saved commercial facts while a replaced reader requires a fresh catalogue pass', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers (id) VALUES ('bullays')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const first = catalogue.begin('bullays', 1)
    catalogue.commitPage('bullays', first.scanId, {
      products: [
        {
          id: 'sauce',
          name: 'Sauce',
          format: '12 kg',
          packaging: '5 sachets de 2 kg',
          unit: 'colis',
          amountCents: 6100,
          taxBasis: 'HT',
          fulfillment: 'delivery',
          priceBasis: 'pack',
          prices: [
            { fulfillment: 'delivery', amountCents: 6100, taxBasis: 'HT', priceBasis: 'pack' },
            { fulfillment: 'pickup', amountCents: 5700, taxBasis: 'HT', priceBasis: 'pack' }
          ]
        }
      ],
      nextCursor: null
    })
    catalogue.invalidate('bullays')
    expect(catalogue.progress('bullays', 1).status).toBe('idle')
    expect(catalogue.product('bullays', 'sauce')).toMatchObject({
      format: '12 kg',
      packaging: '5 sachets de 2 kg',
      unit: 'colis',
      amountCents: 6100,
      fulfillment: 'delivery',
      priceBasis: 'pack',
      prices: [
        { fulfillment: 'delivery', amountCents: 6100, taxBasis: 'HT', priceBasis: 'pack' },
        { fulfillment: 'pickup', amountCents: 5700, taxBasis: 'HT', priceBasis: 'pack' }
      ]
    })
    const restarted = catalogue.begin('bullays', 1)
    expect(restarted.cursor).toBeNull()
    expect(restarted.scanId).not.toBe(first.scanId)
    expect(catalogue.product('bullays', 'sauce')?.packaging).toBe('5 sachets de 2 kg')
  } finally {
    db.close()
  }
})
