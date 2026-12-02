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
