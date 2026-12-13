import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'

it.each([
  { provenance: 'purchase', unit: undefined, priceBasis: undefined, quantity: null, changed: true },
  { provenance: 'manual', unit: undefined, priceBasis: undefined, quantity: 0.33, changed: false },
  {
    provenance: 'purchase',
    unit: 'canette',
    priceBasis: 'unit' as const,
    quantity: 0.33,
    changed: false
  }
])(
  'reads legacy $provenance conversions without altering stored evidence (unit=$unit)',
  ({ provenance, unit, priceBasis, quantity, changed }) => {
    const root = mkdtempSync(join(tmpdir(), 'pegolotti-legacy-purchase-conversion-'))
    let db: Database | undefined
    try {
      const storage = new SupplierStorage(root, [
        { id: 'metro', name: 'Fournisseur', description: '' }
      ])
      const { scanId } = storage.catalogueProducts.begin('metro')
      storage.catalogueProducts.commitPage('metro', scanId, {
        nextCursor: null,
        products: [
          {
            id: 'cherry',
            reference: 'CHERRY',
            name: 'Coca Cola Cherry 33CL X24',
            unit,
            priceBasis
          }
        ]
      })
      const store = storage.restaurantStore
      const article = store.createProduct({ name: 'Coca Cola Cherry', unit: 'l' })
      const link = store.linkOffer({
        productId: article.id,
        supplierId: 'metro',
        supplierProductId: 'cherry',
        kind: 'exact',
        quantityPerPack: 0.33
      }).offers[0]!
      db = new Database(join(root, 'suppliers.sqlite3'))
      const snapshot = JSON.stringify({
        id: 'cherry',
        supplierId: 'metro',
        reference: 'CHERRY',
        name: 'Coca Cola Cherry 33CL X24',
        observedAt: '2026-11-20T12:00:00Z',
        unit,
        priceBasis
      })
      db.prepare(
        'UPDATE restaurantProductOffers SET provenance=?,offerWhenLinked=? WHERE id=?'
      ).run(provenance, snapshot, link.id)
      expect(store.product(article.id)?.offers).toMatchObject([
        {
          id: link.id,
          quantityPerPack: quantity,
          packagingChanged: changed,
          provenance,
          offerWhenLinked: { name: 'Coca Cola Cherry 33CL X24' }
        }
      ])
      expect(
        db
          .prepare(
            'SELECT quantityPerPack,offerWhenLinked,provenance,endedAt FROM restaurantProductOffers WHERE id=?'
          )
          .get(link.id)
      ).toEqual({ quantityPerPack: 0.33, offerWhenLinked: snapshot, provenance, endedAt: null })
    } finally {
      db?.close()
      rmSync(root, { recursive: true, force: true })
    }
  }
)
