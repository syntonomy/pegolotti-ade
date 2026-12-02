import { expect, it } from 'vitest'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import type { SupplierCatalogueProduct } from './supplier-adapter'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { initializeSupplierSchema } from './supplier-schema'

it('links catalogue trade items across suppliers and uses documented consumer units for other packs', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    const suppliers = ['bullays', 'halal-food-service', 'metro'] as const
    db.exec("INSERT INTO suppliers (id) VALUES ('bullays'), ('halal-food-service'), ('metro')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    function save(supplier: PegolottiLiveSupplierId, products: SupplierCatalogueProduct[]): void {
      const { scanId } = catalogue.begin(supplier)
      catalogue.commitPage(supplier, scanId, { products, nextCursor: null })
    }

    const can = '5449000214928'
    const bottle = '5449000050793'
    save('bullays', [
      {
        id: 'can',
        name: 'Cola canette 33 cl',
        identity: { tradeItemGtin: can, containedUnits: 1 }
      },
      { id: 'local', name: 'Carte locale', attributes: [{ name: 'EAN', value: '2000000000008' }] }
    ])
    save('halal-food-service', [
      { id: 'single', name: 'Canette de cola 330 ml', attributes: [{ name: 'EAN13', value: can }] },
      { id: 'local', name: 'Carte locale', attributes: [{ name: 'EAN', value: '2000000000008' }] },
      { id: 'ambiguous', name: 'Cola', attributes: [{ name: 'GTIN', value: `${can}, ${bottle}` }] }
    ])
    save('metro', [
      {
        id: 'case',
        name: 'Cola 24 x 33 cl canette',
        identity: { containedUnitGtin: can, containedUnits: 24 }
      },
      { id: 'bottle', name: 'Cola bouteille 33 cl', attributes: [{ name: 'GTIN', value: can }] },
      {
        id: 'unproved-case',
        name: 'Cola canette 6 x 33 cl',
        attributes: [{ name: 'EAN', value: can }]
      },
      { id: 'other', name: 'Cola', identity: { tradeItemGtin: bottle, containedUnits: 1 } }
    ])

    const relations = (supplier: PegolottiLiveSupplierId, id: string) =>
      catalogue
        .relatedProducts(supplier, id, suppliers)
        ?.map(({ offer, relationship, reason }) => [offer.id, relationship, reason])

    expect(relations('bullays', 'can')).toEqual([
      ['single', 'identique', 'same-gtin'],
      ['case', 'autre_conditionnement', 'same-consumer-unit']
    ])
    expect(relations('metro', 'case')).toEqual([
      ['can', 'autre_conditionnement', 'same-consumer-unit']
    ])
    expect(relations('metro', 'other')).toEqual([])
    expect(relations('bullays', 'local')).toEqual([])
    expect(catalogue.relatedProducts('bullays', 'can', ['bullays'])).toEqual([])

    save('metro', [{ id: 'case', name: 'Cola 24 x 33 cl canette' }])
    expect(relations('bullays', 'can')).toEqual([['single', 'identique', 'same-gtin']])
  } finally {
    db.close()
  }
})

it('matches existing METRO lots only within the documented consumer variant', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers (id) VALUES ('metro')")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const { scanId } = catalogue.begin('metro')
    const article = 'BTY-X396699'
    function product(id: string, name: string, variant: string, bundle: string, count: string) {
      return {
        id,
        name,
        sourceUrl: `https://shop.metro.fr/shop/pv/${article}/${variant}/${bundle}`,
        variantGroupId: article,
        attributes: [{ name: 'Quantité par conditionnement', value: count }]
      }
    }
    catalogue.commitPage('metro', scanId, {
      products: [
        product('single', 'Cola canette 33 cl', '0032', '0021', '1'),
        product('case', 'Cola canette 33 cl', '0032', '0022', '24'),
        product('other-variant', 'Cola canette 33 cl', '0033', '0022', '24'),
        product('bottle', 'Cola bouteille 33 cl', '0032', '0023', '24'),
        product('no-count', 'Cola canette 33 cl', '0032', '0024', '')
      ],
      nextCursor: null
    })
    expect(
      catalogue
        .relatedProducts('metro', 'single', ['metro'])
        ?.map(({ offer, reason }) => [offer.id, reason])
    ).toEqual([['case', 'same-supplier-variant']])
  } finally {
    db.close()
  }
})
