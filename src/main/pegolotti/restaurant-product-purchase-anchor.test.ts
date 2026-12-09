import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { PegolottiOrderLine } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { writeSupplierOrders } from './supplier-orders'
import { purchaseProductKey } from './restaurant-purchase-identity'
import { projectRestaurantOrderLineLinks } from './restaurant-order-line-links'
import { readSupplierPurchases } from './supplier-purchase-documents'
import { supplierLineFingerprint } from './supplier-purchase-lineage'
import { readProduct } from './restaurant-store-records'
import { ReviewedRestaurantMatchStale } from './restaurant-product-match-evidence'
import type { ReviewedStoreMatch } from './restaurant-product-reviewed-matches'

const supplier = 'connector-1234567890abcdef'

function withPurchasedArticle(
  reference: string | null,
  run: (
    storage: SupplierStorage,
    db: Database,
    productId: string,
    match: ReviewedStoreMatch
  ) => void
) {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-purchase-anchor-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, [
      { id: supplier, name: 'Fournisseur d’achat', description: '' },
      { id: 'metro', name: 'Autre fournisseur', description: '' }
    ])
    const product = storage.restaurantStore.createProduct({ name: 'Eau Maison A', unit: 'l' })
    db = new Database(join(root, 'suppliers.sqlite3'))
    const line: PegolottiOrderLine = {
      name: 'Maison A Eau de source 24 x 50 cl 2+1 offert',
      reference,
      quantity: 2,
      unitPriceCents: 1398,
      totalCents: 2796,
      taxBasis: 'HT'
    }
    writeSupplierOrders(db, supplier, [
      {
        id: 'purchase-water',
        reference: 'ORDER-42',
        orderedOn: '2026-10-20',
        status: 'Livré',
        totalCents: 2796,
        currency: 'EUR',
        detailsStatus: 'available',
        lines: [line]
      }
    ])
    db.prepare('INSERT INTO restaurantPurchaseProductKeys VALUES (?, ?, ?)').run(
      purchaseProductKey(supplier, line),
      product.id,
      supplier
    )
    projectRestaurantOrderLineLinks(db, readSupplierPurchases(db).purchases)
    const catalogue = new SupplierCatalogueProducts((operation) => operation(db!))
    for (const id of [supplier, 'metro'] as const) {
      const { scanId } = catalogue.begin(id)
      catalogue.commitPage(id, scanId, {
        nextCursor: null,
        products: [
          {
            id: 'water',
            reference: id === supplier ? 'WATER-42' : 'SECOND-9',
            name: 'Maison A Eau de source 24 x 50 cl',
            brand: 'Maison A',
            packaging: '24 x 50 cl'
          }
        ]
      })
    }
    run(storage, db, product.id, {
      reference: null,
      offer: storage.catalogueProducts.product(supplier, 'water')!,
      relationship: 'identique',
      authorizedSuppliers: [supplier, 'metro'],
      purchase: {
        sourceId: JSON.stringify([supplier, 'order', 'purchase-water']),
        lineId: 1,
        fingerprint: supplierLineFingerprint(line)
      }
    })
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
}

function record(storage: SupplierStorage, productId: string, match: ReviewedStoreMatch) {
  return storage.restaurantStore.productProposals.record({
    uid: 'purchase-review',
    botId: 'products',
    productId,
    newItem: true,
    candidates: [
      {
        supplierId: match.offer.supplierId,
        supplierProductId: match.offer.id,
        kind: match.relationship,
        evidence: 'Achat source identifié par sa référence ; même marque, eau et format documentés.'
      }
    ]
  }).revision
}

it('creates the first exact reference from an immutable purchased line, then links another supplier without rewriting the purchase', () => {
  withPurchasedArticle('WATER-42#2F1', (storage, db, productId, match) => {
    const proposals = storage.restaurantStore.productProposals
    expect(readProduct(db, productId)?.offers).toEqual([])
    const revision = record(storage, productId, match)
    for (const invalid of [
      { ...match, purchase: { ...match.purchase!, fingerprint: '0'.repeat(64) } },
      { ...match, purchase: { ...match.purchase!, lineId: 2 } }
    ]) {
      expect(() => proposals.applyReviewed('purchase-review', revision, [invalid])).toThrow(
        ReviewedRestaurantMatchStale
      )
    }
    expect(() =>
      proposals.applyReviewed('purchase-review', revision, [
        {
          ...match,
          authorizedSuppliers: ['metro']
        }
      ])
    ).toThrow()
    const first = proposals.applyReviewed('purchase-review', revision, [match])
    expect(first.a_verifier).toEqual([])
    expect(first.appliques).toMatchObject([{ supplierId: supplier, quantityPerPack: 12 }])
    const cross = {
      ...match,
      reference: match.offer,
      purchase: undefined,
      offer: storage.catalogueProducts.product('metro', 'water')!
    }
    const next = record(storage, productId, cross)
    expect(proposals.applyReviewed('purchase-review', next, [cross]).a_verifier).toEqual([])
    expect(
      readProduct(db, productId)
        ?.offers.map(({ supplierId, quantityPerPack }) => [supplierId, quantityPerPack])
        .sort()
    ).toEqual([
      [supplier, 12],
      ['metro', 12]
    ])
    expect(
      db
        .prepare('SELECT linesJson, totalCents FROM supplierOrders WHERE id = ?')
        .get('purchase-water')
    ).toEqual({
      linesJson:
        '[{"name":"Maison A Eau de source 24 x 50 cl 2+1 offert","reference":"WATER-42#2F1","quantity":2,"unitPriceCents":1398,"totalCents":2796,"taxBasis":"HT"}]',
      totalCents: 2796
    })
  })
})

it('does not turn a similar purchase name into a first exact catalogue link when its identifier is absent', () => {
  withPurchasedArticle(null, (storage, db, productId, match) => {
    const revision = record(storage, productId, match)
    const result = storage.restaurantStore.productProposals.applyReviewed(
      'purchase-review',
      revision,
      [match]
    )
    expect(result.appliques).toEqual([])
    expect(result.a_verifier).toMatchObject([{ supplierId: supplier, supplierProductId: 'water' }])
    expect(readProduct(db, productId)?.offers).toEqual([])
  })
})

it('keeps contradictory packaging distinct even when the purchased SKU identifies the current source', () => {
  withPurchasedArticle('WATER-42', (storage, db, productId, match) => {
    db.prepare(`UPDATE supplierCatalogueProducts SET document = json_set(document,
      '$.name', 'Maison A Eau de source 12 x 50 cl', '$.packaging', '12 x 50 cl')
      WHERE supplierId = ? AND id = 'water'`).run(supplier)
    const changed = { ...match, offer: storage.catalogueProducts.product(supplier, 'water')! }
    const revision = record(storage, productId, changed)
    const result = storage.restaurantStore.productProposals.applyReviewed(
      'purchase-review',
      revision,
      [changed]
    )
    expect(result.appliques).toEqual([])
    expect(result.a_verifier).toMatchObject([{ supplierId: supplier, supplierProductId: 'water' }])
    expect(readProduct(db, productId)?.offers).toEqual([])
  })
})
