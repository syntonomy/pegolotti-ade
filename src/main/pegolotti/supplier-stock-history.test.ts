import { expect, it } from 'vitest'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import Database from '../sqlite/sync-database'
import type { SupplierAdapter } from './supplier-adapter'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { SupplierCommerce } from './supplier-commerce'
import { initializeSupplierSchema } from './supplier-schema'
import { initializeSupplierStockHistory } from './supplier-stock-history'

const supplierId = 'halal-food-service'
const accountKey = 'linked-account'

it('recovers the historic signed stock and stores exact live changes for the linked account', async () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec(
      "DROP TABLE supplierStockObservations; INSERT INTO suppliers(id) VALUES ('halal-food-service');"
    )
    db.prepare('INSERT INTO supplierAccounts VALUES (?, ?)').run(supplierId, accountKey)
    const item: PegolottiCatalogueProduct = {
      supplierId,
      id: '314:0',
      reference: 'fr11',
      name: 'Mozzarella',
      packaging: '5 sachets de 2 kg',
      observedAt: '2025-01-01T07:00:00.000Z',
      stockEvidence: { reportedQuantity: -1386, orderAllowed: true, outOfStockOrderAllowed: true }
    }
    db.prepare('INSERT INTO supplierCatalogueProducts VALUES (?, ?, ?, ?, ?, ?)').run(
      supplierId,
      item.id,
      'legacy',
      item.name,
      item.name,
      JSON.stringify(item)
    )
    initializeSupplierStockHistory(db)

    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    let observedAt = '2025-01-02T07:00:00.000Z'
    let liveQuantity: number | null = 0
    const adapter: SupplierAdapter = {
      id: supplierId,
      name: 'Halal Food Service',
      description: '',
      async readDispatchOffer() {
        return {
          product: {
            ...item,
            observedAt,
            stockEvidence: {
              reportedQuantity: liveQuantity,
              orderAllowed: true,
              outOfStockOrderAllowed: true
            }
          },
          vatRate: null,
          stockPacks: null,
          availableOn: null,
          deliveryOn: null,
          validThrough: null
        }
      }
    }
    const commerce = new SupplierCommerce(
      catalogue,
      () => adapter,
      async () => accountKey,
      undefined,
      undefined,
      undefined,
      undefined,
      () => accountKey
    )
    expect((await commerce.checkLiveOffer(supplierId, item.id, () => true)).status).toBe('verified')
    observedAt = '2025-01-03T07:00:00.000Z'
    await commerce.checkLiveOffer(supplierId, item.id, () => true)
    liveQuantity = null
    observedAt = '2025-01-04T07:00:00.000Z'
    await commerce.checkLiveOffer(supplierId, item.id, () => true)

    expect(await commerce.stockHistory(supplierId, item.id)).toEqual([
      {
        observedAt: '2025-01-01T07:00:00.000Z',
        lastSeenAt: '2025-01-03T07:00:00.000Z',
        reportedQuantity: 0,
        orderAllowed: true,
        outOfStockOrderAllowed: true
      }
    ])
    db.exec("UPDATE supplierAccounts SET accountKey = 'another-account'")
    initializeSupplierStockHistory(db)
    expect(await commerce.stockHistory(supplierId, item.id)).toEqual([])
  } finally {
    db.close()
  }
})

it('keeps catalogue quantities separate after a change of METRO Halle or fulfillment', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec(
      "INSERT INTO suppliers(id) VALUES ('metro'); INSERT INTO supplierAccounts VALUES ('metro', 'linked-account');"
    )
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const product = {
      id: 'catalogue-variant',
      name: 'Un produit METRO',
      sourceUrl: 'https://shop.metro.fr/catalogue/reference',
      packaging: 'carton',
      stockEvidence: { reportedQuantity: 48, orderAllowed: true, outOfStockOrderAllowed: null }
    }
    const save = (establishment: string, mode: string, reportedQuantity: number | null) => {
      catalogue.commitPage(
        'metro',
        catalogue.begin('metro').scanId,
        {
          nextCursor: null,
          products: [
            {
              ...product,
              attributes: [
                { name: 'Halle METRO', value: establishment },
                { name: 'Mode de retrait METRO', value: mode }
              ],
              stockEvidence: { ...product.stockEvidence, reportedQuantity }
            }
          ]
        },
        accountKey
      )
    }
    save('00001', 'CLICK_AND_COLLECT', 2_147_482_081)
    expect(catalogue.stockHistory('metro', product.id)).toEqual([])
    save('00001', 'CLICK_AND_COLLECT', 48)
    expect(
      catalogue.stockHistory('metro', product.id).map((point) => point.reportedQuantity)
    ).toEqual([48])
    save('00001', 'FSD', null)
    expect(catalogue.stockHistory('metro', product.id)).toEqual([])
    save('00002', 'CLICK_AND_COLLECT', 12)
    expect(
      catalogue.stockHistory('metro', product.id).map((point) => point.reportedQuantity)
    ).toEqual([12])
  } finally {
    db.close()
  }
})

it('stores a sentinel-minus-sales stock as unknown and hides older placeholder counts', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec(
      "INSERT INTO suppliers(id) VALUES ('halal-food-service'); INSERT INTO supplierAccounts VALUES ('halal-food-service', 'linked-account');"
    )
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const save = (reportedQuantity: number) =>
      catalogue.commitPage(
        supplierId,
        catalogue.begin(supplierId).scanId,
        {
          nextCursor: null,
          products: [
            {
              id: '777:0',
              name: 'Boite à salade 1000 ml x 200',
              availability: 'available',
              stockEvidence: { reportedQuantity, orderAllowed: true, outOfStockOrderAllowed: true }
            }
          ]
        },
        accountKey
      )
    save(12)
    const legacy = db.prepare(`
      INSERT INTO supplierStockObservations
      SELECT supplierId, accountProof, productId, referenceFormat, ?, ?, ?, 1, 1
      FROM supplierStockObservations LIMIT 1
    `)
    legacy.run('2999-01-01T00:00:00.000Z', '2999-01-01T00:00:00.000Z', -22_000_051)
    legacy.run('2999-01-02T00:00:00.000Z', '2999-01-02T00:00:00.000Z', 99_957)
    save(49_990)

    expect(catalogue.product(supplierId, '777:0')).toMatchObject({
      availability: 'available',
      stockEvidence: { reportedQuantity: null, orderAllowed: true }
    })
    expect(
      catalogue.stockHistory(supplierId, '777:0').map((point) => point.reportedQuantity)
    ).toEqual([12, 0])
  } finally {
    db.close()
  }
})
