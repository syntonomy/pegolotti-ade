import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { readSupplierPriceMovements } from './supplier-price-history'
import { initializeSupplierSchema } from './supplier-schema'

it('records catalogue price changes between relevés as portal price movements', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('khadispal')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const read = (amountCents: number) =>
      catalogue.commitPage(
        'khadispal',
        catalogue.begin('khadispal').scanId,
        {
          nextCursor: null,
          products: [
            {
              id: 'perrier-24',
              reference: 'PER24',
              name: 'Perrier 33 cl x 24',
              packaging: 'carton',
              amountCents,
              taxBasis: 'HT'
            }
          ]
        },
        undefined,
        { recordsPrices: true }
      )
    read(1290)
    read(1290)
    read(1390)

    expect(
      readSupplierPriceMovements(db, ['khadispal'], 'all', 'portal').map(
        ({ reference, amountCents, previousAmountCents }) => ({
          reference,
          amountCents,
          previousAmountCents
        })
      )
    ).toEqual([{ reference: 'PER24', amountCents: 1390, previousAmountCents: 1290 }])
  } finally {
    db.close()
  }
})

it('tracks the delivery price of a delivery and pickup listing and credits the collection that read it', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec(`INSERT INTO suppliers(id) VALUES ('halal-food-service');
      INSERT INTO supplierRuns (id, supplierId, trigger, status, startedAt, priceCount, priceChanges)
      VALUES ('run-1', 'halal-food-service', 'scheduled', 'done', '2026-12-13T16:45:33Z', 0, 0)`)
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const read = (delivery: number, runId?: string) =>
      catalogue.commitPage(
        'halal-food-service',
        catalogue.begin('halal-food-service', 0, { runId }).scanId,
        {
          nextCursor: null,
          products: [
            {
              id: '2396:0',
              reference: 'AR00439',
              name: 'Barquette de frite x250',
              amountCents: delivery,
              taxBasis: 'HT',
              prices: [
                { fulfillment: 'delivery', amountCents: delivery, taxBasis: 'HT' },
                { fulfillment: 'pickup', amountCents: 549, taxBasis: 'HT' }
              ]
            }
          ]
        },
        undefined,
        { recordsPrices: true }
      )
    read(599)
    read(649, 'run-1')

    expect(
      readSupplierPriceMovements(db, ['halal-food-service'], 'all', 'portal').map(
        ({ reference, amountCents, previousAmountCents }) => ({
          reference,
          amountCents,
          previousAmountCents
        })
      )
    ).toEqual([{ reference: 'AR00439', amountCents: 649, previousAmountCents: 599 }])
    expect(
      db.prepare("SELECT priceCount, priceChanges FROM supplierRuns WHERE id = 'run-1'").get()
    ).toEqual({ priceCount: 1, priceChanges: 1 })
  } finally {
    db.close()
  }
})
