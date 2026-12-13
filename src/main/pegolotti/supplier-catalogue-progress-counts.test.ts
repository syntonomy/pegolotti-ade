import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { initializeSupplierSchema } from './supplier-schema'
import { countCataloguePage } from './supplier-catalogue-progress-counts'

it('counts a product listed in several category pages once per scan', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    const id = 'connector-0123456789abcdef'
    db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(id)
    const page = (ids: string[]) => ({
      products: ids.map((productId) => ({ id: productId, name: `Produit ${productId}` })),
      nextCursor: null
    })
    expect(countCataloguePage(db, id, page(['1', '2', '3'])).inspected).toBe(3)
    expect(countCataloguePage(db, id, page(['2', '3', '4'])).inspected).toBe(1)
  } finally {
    db.close()
  }
})
