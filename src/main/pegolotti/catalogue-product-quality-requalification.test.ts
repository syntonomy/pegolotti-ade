import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { initializeSupplierSchema } from './supplier-schema'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { SupplierPromotionStorage } from './supplier-promotion-storage'
import { catalogueStorePackQuantity } from './restaurant-purchase-packaging'

it('distinguishes contradictory quantities from unestablished packaging levels without inventing conversions', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const { scanId } = catalogue.begin('bullays')
    catalogue.commitPage('bullays', scanId, {
      products: [
        { id: 'fr11', name: 'Mozzarella', format: '12kg', packaging: '5 Sachets de 2kg/colis' },
        {
          id: 'FR01',
          name: 'Cheddar',
          format: '9 x 1,4 kg',
          packaging: '9 barres de 1kg / Carton'
        },
        {
          id: 'pa07',
          name: 'Toastie',
          format: '2,5kg',
          packaging: '4 x 2kg / Carton Origine : Pays-bas'
        },
        { id: 'VR66', name: 'Burger 85g', format: '85g', packaging: '11.2Kg' },
        {
          id: 'pa15',
          name: 'Crisscut',
          format: '10 kg',
          packaging: 'Sac de 2 kg Idéal pour : accompagnements, snacks'
        },
        { id: 'VR67', name: 'Burger 55g', format: '55g', packaging: '10.4Kg' },
        { id: 'VR68', name: 'Burger 75g', format: '75g', packaging: '11.55Kg' },
        { id: 'VR70', name: 'Burger 65g', format: '65g', packaging: '12.48Kg' },
        { id: 'unscoped-count', name: 'Counted pack', format: '12kg', packaging: '5 pièces' },
        {
          id: 'scoped-count',
          name: 'Known unit count',
          packaging: '5 pièces',
          attributes: [{ name: 'Quantité unitaire', value: '2 kg' }]
        }
      ],
      nextCursor: null
    })
    expect(
      [
        'fr11',
        'FR01',
        'pa07',
        'VR66',
        'pa15',
        'VR67',
        'VR68',
        'VR70',
        'unscoped-count',
        'scoped-count'
      ].map((id) => {
        const product = catalogue.product('bullays', id)!
        return [
          id,
          product.qualityIssues?.map(({ code }) => code) ?? [],
          catalogueStorePackQuantity(product, 'kg')
        ]
      })
    ).toEqual([
      ['fr11', [], null],
      ['FR01', ['pack-quantity-conflict'], null],
      ['pa07', [], null],
      ['VR66', [], null],
      ['pa15', [], null],
      ['VR67', [], null],
      ['VR68', [], null],
      ['VR70', [], null],
      ['unscoped-count', [], null],
      ['scoped-count', [], 10]
    ])
    expect(catalogue.list('bullays', '', 0, 30, { qualityIssuesOnly: true })).toMatchObject({
      total: 1,
      products: [{ id: 'FR01' }]
    })
    expect(catalogue.progress('bullays').qualityWarningCount).toBe(1)

    const componentScan = catalogue.begin('bullays')
    catalogue.commitPage('bullays', componentScan.scanId, {
      products: [
        {
          id: 'component',
          name: 'Toastie',
          format: '2,5kg',
          packaging: '4 x 2kg / Carton',
          attributes: [{ name: 'Quantité unitaire', value: '2,5 kg' }]
        }
      ],
      nextCursor: null
    })
    expect(catalogue.product('bullays', 'component')?.qualityIssues).toMatchObject([
      {
        code: 'pack-quantity-conflict',
        calculation: '1 × 2 kg = 2 kg ; autre quantité publiée : 2,5 kg.'
      }
    ])
  } finally {
    db.close()
  }
})

it('requalifies legacy catalogue and promotion warnings while preserving source data and import progress', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
    const raw = {
      supplierId: 'bullays',
      id: 'burger',
      name: 'Burger',
      format: '85g',
      packaging: '11.2Kg',
      observedAt: '2026-12-01T10:00:00.000Z',
      amountCents: 7999,
      taxBasis: 'HT',
      attributes: [{ name: 'Description courte', value: 'Format : 85g Conditionnement : 11.2Kg' }],
      prices: [{ amountCents: 7999, fulfillment: 'delivery', sourceLabel: 'Prix en livraison' }]
    }
    const oldDocument = JSON.stringify({
      ...raw,
      qualityIssues: [
        { code: 'pack-quantity-conflict', sources: [], calculation: 'ancienne comparaison' }
      ]
    })
    const contradictoryDocument = JSON.stringify({
      supplierId: 'bullays',
      id: 'cheddar',
      name: 'Cheddar',
      format: '9 x 1,4 kg',
      packaging: '9 barres de 1kg / Carton',
      observedAt: '2026-12-01T10:00:00.000Z',
      amountCents: 7549
    })
    db.prepare(`INSERT INTO supplierCatalogueImports(supplierId, scanId, status, updatedAt)
      VALUES ('bullays', 'source-scan', 'complete', '2026-12-01T10:00:00.000Z')`).run()
    db.prepare(
      `INSERT INTO supplierCatalogueProducts VALUES ('bullays', 'burger', 'source-scan', 'burger', 'burger', ?)`
    ).run(oldDocument)
    db.prepare(
      `INSERT INTO supplierPromotionProducts VALUES ('bullays', 'burger', 'burger', 'burger', ?)`
    ).run(oldDocument)
    db.prepare(`INSERT INTO supplierPromotionPeriods
      (supplierId, id, store, firstSeenAt, lastSeenAt, label, keywords, document)
      VALUES ('bullays', 'burger', '', '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z', 'burger', 'burger', ?)`).run(
      oldDocument
    )
    db.prepare(
      `INSERT INTO supplierCatalogueProducts VALUES ('bullays', 'cheddar', 'source-scan', 'cheddar', 'cheddar', ?)`
    ).run(contradictoryDocument)
    db.prepare(
      `INSERT INTO supplierPromotionProducts VALUES ('bullays', 'cheddar', 'cheddar', 'cheddar', ?)`
    ).run(contradictoryDocument)
    db.prepare(`INSERT INTO supplierPromotionPeriods
      (supplierId, id, store, firstSeenAt, lastSeenAt, label, keywords, document)
      VALUES ('bullays', 'cheddar', '', '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z', 'cheddar', 'cheddar', ?)`).run(
      contradictoryDocument
    )
    db.exec('PRAGMA user_version = 7')

    initializeSupplierSchema(db)

    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const promotions = new SupplierPromotionStorage((work) => work(db))
    expect(catalogue.list('bullays', '', 0, 30, { qualityIssuesOnly: true })).toMatchObject({
      total: 1,
      products: [{ id: 'cheddar', qualityIssues: [{ code: 'pack-quantity-conflict' }] }]
    })
    expect(promotions.list('bullays', '', 0, 30, { qualityIssuesOnly: true }).total).toBe(1)
    expect(
      promotions.list('bullays', '', 0, 30, { qualityIssuesOnly: true, promotionHistory: true })
        .total
    ).toBe(1)
    expect(catalogue.progress('bullays')).toMatchObject({
      runId: 'source-scan',
      status: 'complete',
      updatedAt: '2026-12-01T10:00:00.000Z',
      qualityWarningCount: 1
    })
    for (const table of [
      'supplierCatalogueProducts',
      'supplierPromotionProducts',
      'supplierPromotionPeriods'
    ]) {
      const row = db.prepare(`SELECT document FROM ${table} WHERE id='burger'`).get()!
      expect(JSON.parse(String(row.document))).toEqual(raw)
      const contradiction = db
        .prepare(
          `SELECT json_remove(document, '$.qualityIssues') AS document FROM ${table} WHERE id='cheddar'`
        )
        .get()!
      expect(JSON.parse(String(contradiction.document))).toEqual(JSON.parse(contradictoryDocument))
    }
    expect(catalogueStorePackQuantity(catalogue.product('bullays', 'burger')!, 'kg')).toBeNull()
  } finally {
    db.close()
  }
})

it('persists newly detected promotion conflicts for the quality filter and history', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('bullays')")
    const promotions = new SupplierPromotionStorage((work) => work(db))
    promotions.record('bullays', '5c6e5e07-dd94-4710-a196-e511ba3cc8b7', {
      coverage: 'listed',
      products: [
        {
          id: 'cheddar',
          name: 'Cheddar',
          format: '9 x 1,4 kg',
          packaging: '9 barres de 1kg / Carton',
          promotion: 'active',
          promotionEvidence: { kind: 'supplier-listing', label: 'Offre du portail' }
        }
      ]
    })
    expect(promotions.list('bullays', '', 0, 30, { qualityIssuesOnly: true })).toMatchObject({
      total: 1,
      products: [{ id: 'cheddar', qualityIssues: [{ code: 'pack-quantity-conflict' }] }]
    })
    expect(
      promotions.list('bullays', '', 0, 30, { qualityIssuesOnly: true, promotionHistory: true })
        .total
    ).toBe(1)
  } finally {
    db.close()
  }
})
