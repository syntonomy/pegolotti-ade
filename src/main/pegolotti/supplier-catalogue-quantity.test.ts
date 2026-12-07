import { expect, it } from 'vitest'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import Database from '../sqlite/sync-database'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { initializeSupplierSchema } from './supplier-schema'

it('retains the purchase constraints verified by a current dispatch offer', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const { scanId } = catalogue.begin('bullays')
    catalogue.commitPage('bullays', scanId, {
      products: [{ id: 'dessert', name: 'Dessert', amountCents: 153, taxBasis: 'HT' }],
      nextCursor: null
    })
    const previous = catalogue.product('bullays', 'dessert')!
    const observed: PegolottiCatalogueProduct = {
      ...previous,
      minQuantity: 5,
      quantityStep: 5,
      observedAt: previous.observedAt
    }
    catalogue.recordDispatchObservation(previous, observed)
    expect(catalogue.product('bullays', 'dessert')).toMatchObject({
      minQuantity: 5,
      quantityStep: 5
    })
  } finally {
    db.close()
  }
})
