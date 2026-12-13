import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { readRestaurantPurchasedOffers } from './restaurant-purchased-offers'
import { SupplierStorage } from './supplier-storage'

const suppliers = [{ id: 'bullays', name: 'Fournisseur A', description: '' }] as const

it('lists only the active exact offers of articles the restaurant bought', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-purchased-offers-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, suppliers)
    const { scanId } = storage.catalogueProducts.begin('bullays')
    storage.catalogueProducts.commitPage('bullays', scanId, {
      nextCursor: null,
      products: [
        { id: 'butter', name: 'Beurre doux', amountCents: 1240, minQuantity: 2, quantityStep: 2 },
        { id: 'cream', name: 'Crème', amountCents: 530 },
        { id: 'flour', name: 'Farine', amountCents: 180 },
        { id: 'sugar', name: 'Sucre', amountCents: 120 }
      ]
    })
    db = new Database(join(root, 'suppliers.sqlite3'))
    db.exec(`INSERT INTO restaurantProducts(id,name,searchName,unit,createdAt,nameOrigin) VALUES
      ('beurre','Beurre','beurre','kg','2026-12-07','purchase'),
      ('creme','Crème','creme','l','2026-12-07','purchase'),
      ('farine','Farine','farine','kg','2026-12-07','manual'),
      ('sucre','Sucre','sucre','kg','2026-12-07','purchase')`)
    db.exec(`INSERT INTO restaurantPurchaseProductKeys VALUES
      ('k-beurre','beurre','bullays'), ('k-creme','creme','bullays'), ('k-sucre','sucre','bullays')`)
    db.exec(`INSERT INTO restaurantProductOffers
      (id,productId,supplierId,supplierProductId,kind,relationship,linkedAt,endedAt,offerWhenLinked) VALUES
      ('l1','beurre','bullays','butter','exact','identique','2026-12-07',NULL,'{}'),
      ('l2','creme','bullays','cream','alternative','alternative','2026-12-07',NULL,'{}'),
      ('l3','farine','bullays','flour','exact','identique','2026-12-07',NULL,'{}'),
      ('l4','sucre','bullays','sugar','exact','identique','2026-12-07','2026-12-08','{}')`)

    expect(readRestaurantPurchasedOffers(db, 'bullays')).toEqual([
      { key: 'butter', name: 'Beurre', amountCents: 1240, minQuantity: 2, quantityStep: 2 }
    ])
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
})
