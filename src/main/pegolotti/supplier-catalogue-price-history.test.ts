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
