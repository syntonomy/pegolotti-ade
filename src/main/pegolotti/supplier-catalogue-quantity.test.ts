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

it('keeps the rules and refusal read in the supplier cart across the next import', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const importPage = () => {
      const { scanId } = catalogue.begin('bullays')
      catalogue.commitPage('bullays', scanId, {
        products: [
          {
            id: 'eau',
            name: 'Eau 33cl',
            packaging: '24 / pack Origine : Pologne',
            amountCents: 480,
            taxBasis: 'HT'
          }
        ],
        nextCursor: null
      })
    }
    importPage()
    catalogue.recordQuantityObservation('bullays', 'eau', {
      minQuantity: 6,
      quantityStep: 6,
      refusal: 'Quantité minimale : 6.'
    })
    importPage()
    expect(catalogue.product('bullays', 'eau')).toMatchObject({
      packaging: '24 / pack',
      minQuantity: 6,
      quantityStep: 6,
      attributes: [
        { name: 'Origine', value: 'Pologne' },
        {
          name: 'Refus du fournisseur',
          value: expect.stringMatching(/^\d{4}-\d{2}-\d{2} : Quantité minimale : 6\.$/)
        }
      ]
    })
  } finally {
    db.close()
  }
})

it('drops a rule the supplier no longer publishes and a refusal the portal since accepted', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const importPage = (minQuantity?: number) => {
      const { scanId } = catalogue.begin('bullays')
      catalogue.commitPage('bullays', scanId, {
        products: [{ id: 'eau', name: 'Eau 33cl', amountCents: 480, taxBasis: 'HT', minQuantity }],
        nextCursor: null
      })
    }
    importPage(6)
    catalogue.recordQuantityObservation('bullays', 'eau', { refusal: 'Rupture de stock.' })
    catalogue.recordQuantityObservation('bullays', 'eau', { refusal: null })
    importPage()
    const product = catalogue.product('bullays', 'eau')!
    expect(product.minQuantity ?? null).toBeNull()
    expect(product.attributes ?? []).toEqual([])
  } finally {
    db.close()
  }
})
