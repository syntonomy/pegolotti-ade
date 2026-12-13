import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { initializePegolottiBasketDraft } from './basket-draft'
import {
  mergeRestaurantStoreProductGroup,
  restaurantStoreProtectedProductIds
} from './restaurant-store-consolidation-write'
import { initializeRestaurantStoreSchema } from './restaurant-store-schema'
import {
  keepRestaurantLegacyMerge,
  readRestaurantLegacyMerges,
  readRestaurantProductMerges,
  separateRestaurantProductMerge
} from './restaurant-product-merges'

function withStore(run: (db: Database) => void): void {
  const db = new Database(':memory:')
  try {
    db.exec("CREATE TABLE suppliers (id TEXT PRIMARY KEY); INSERT INTO suppliers VALUES ('metro')")
    initializeRestaurantStoreSchema(db)
    initializePegolottiBasketDraft(db)
    db.exec(`
      INSERT INTO restaurantProducts(id, name, searchName, unit, createdAt) VALUES
        ('keeper', 'Farine', 'farine', 'kg', '2026-11-01'),
        ('source', 'Farine 5 kg', 'farine 5 kg', 'kg', '2026-11-01'),
        ('old-alias', 'Farine 1 kg', 'farine 1 kg', 'kg', '2026-11-01');
      UPDATE restaurantProducts SET mergedInto = 'source' WHERE id = 'old-alias';
      INSERT INTO restaurantPurchaseProductKeys VALUES ('farine-5-kg', 'source', 'metro');
      INSERT INTO restaurantProductOffers
        (id, productId, supplierId, supplierProductId, kind, quantityPerPack, linkedAt, endedAt, offerWhenLinked)
      VALUES
        ('alt', 'keeper', 'metro', 'pack-5', 'alternative', 5, '2026-11-01', NULL, '{"packaging":"5 kg"}'),
        ('exact', 'source', 'metro', 'pack-5', 'exact', 5, '2026-11-01', NULL, '{"packaging":"5 kg"}'),
        ('other', 'source', 'metro', 'pack-10', 'exact', 10, '2026-11-01', NULL, '{"packaging":"10 kg"}'),
        ('old', 'source', 'metro', 'pack-5', 'exact', 5, '2026-10-01', '2026-11-01', '{"packaging":"5 kg"}');
    `)
    run(db)
  } finally {
    db.close()
  }
}

it('retains supplier pack links and purchase history when grouping two store products', () => {
  withStore((db) => {
    expect(mergeRestaurantStoreProductGroup(db, 'keeper', ['source'])).toBe(true)
    expect(db.prepare('SELECT id, mergedInto FROM restaurantProducts ORDER BY id').all()).toEqual([
      { id: 'keeper', mergedInto: null },
      { id: 'old-alias', mergedInto: 'keeper' },
      { id: 'source', mergedInto: 'keeper' }
    ])
    expect(
      db
        .prepare(`SELECT id, productId, quantityPerPack, endedAt IS NULL AS active
        FROM restaurantProductOffers ORDER BY id`)
        .all()
    ).toEqual([
      { id: 'alt', productId: 'keeper', quantityPerPack: 5, active: 0 },
      { id: 'exact', productId: 'keeper', quantityPerPack: 5, active: 1 },
      { id: 'old', productId: 'keeper', quantityPerPack: 5, active: 0 },
      { id: 'other', productId: 'keeper', quantityPerPack: 10, active: 1 }
    ])
    expect(
      db.prepare('SELECT identity, productId FROM restaurantPurchaseProductKeys').all()
    ).toEqual([{ identity: 'farine-5-kg', productId: 'keeper' }])
  })
})

it('preserves an active draft reference and a source stock count during consolidation', () => {
  withStore((db) => {
    db.exec(`INSERT INTO restaurantBasketDraft VALUES
      (1, '{"needs":[{"productId":"keeper","requiredReference":{"linkId":"alt"}}]}')`)
    expect(mergeRestaurantStoreProductGroup(db, 'keeper', ['source'])).toBe(false)
    expect(
      db.prepare("SELECT endedAt FROM restaurantProductOffers WHERE id = 'alt'").get()
    ).toEqual({
      endedAt: null
    })
    db.exec(`
      DELETE FROM restaurantBasketDraft;
      INSERT INTO restaurantInventoryObservations VALUES
        ('count', 'source', 'stock-identity', 1, 5000000, '2026-11-01', '2026-11-01', 'counted');
    `)
    expect(restaurantStoreProtectedProductIds(db)).toEqual(new Set(['source']))
    expect(mergeRestaurantStoreProductGroup(db, 'keeper', ['source'])).toBe(false)
    expect(
      db
        .prepare(
          "SELECT productId FROM restaurantPurchaseProductKeys WHERE identity = 'farine-5-kg'"
        )
        .get()
    ).toEqual({
      productId: 'source'
    })
  })
})

it('separates a merged article back to its own links and purchases and keeps it apart afterwards', () => {
  withStore((db) => {
    expect(
      mergeRestaurantStoreProductGroup(db, 'keeper', ['source'], false, {
        origin: 'review',
        reason: 'Même farine'
      })
    ).toBe(true)
    const [merge] = readRestaurantProductMerges(db, 'keeper')
    expect(merge).toMatchObject({
      sourceId: 'source',
      sourceName: 'Farine 5 kg',
      origin: 'review',
      reason: 'Même farine'
    })
    separateRestaurantProductMerge(db, 'keeper', merge!.id)
    expect(db.prepare('SELECT id, mergedInto FROM restaurantProducts ORDER BY id').all()).toEqual([
      { id: 'keeper', mergedInto: null },
      { id: 'old-alias', mergedInto: 'source' },
      { id: 'source', mergedInto: null }
    ])
    expect(
      db
        .prepare(`SELECT id, productId, endedAt IS NULL AS active
        FROM restaurantProductOffers ORDER BY id`)
        .all()
    ).toEqual([
      { id: 'alt', productId: 'keeper', active: 1 },
      { id: 'exact', productId: 'source', active: 1 },
      { id: 'old', productId: 'source', active: 0 },
      { id: 'other', productId: 'source', active: 1 }
    ])
    expect(
      db.prepare('SELECT identity, productId FROM restaurantPurchaseProductKeys').all()
    ).toEqual([{ identity: 'farine-5-kg', productId: 'source' }])
    expect(readRestaurantProductMerges(db, 'keeper')).toEqual([])
    expect(mergeRestaurantStoreProductGroup(db, 'source', ['keeper'])).toBe(false)
  })
})

it('gives a recipe need back to the separated article after a reviewed merge moved it', () => {
  withStore((db) => {
    db.exec(`INSERT INTO restaurantRecipeNeedBindings VALUES
      ('burger', 'pain', 'fingerprint', 'source', 'kg', 'binding');
      UPDATE restaurantProductOffers SET provenance = 'catalogue'`)
    expect(mergeRestaurantStoreProductGroup(db, 'keeper', ['source'], true)).toBe(true)
    const binding = db.prepare('SELECT productId FROM restaurantRecipeNeedBindings')
    expect(binding.get()).toEqual({ productId: 'keeper' })
    const [merge] = readRestaurantProductMerges(db, 'keeper')
    separateRestaurantProductMerge(db, 'keeper', merge!.id)
    expect(binding.get()).toEqual({ productId: 'source' })
  })
})

it('flags a merge made before the journal until the owner keeps it, without changing it', () => {
  withStore((db) => {
    expect(readRestaurantLegacyMerges(db)).toEqual([
      {
        sourceId: 'old-alias',
        sourceName: 'Farine 1 kg',
        keeperId: 'source',
        keeperName: 'Farine 5 kg'
      }
    ])
    expect(mergeRestaurantStoreProductGroup(db, 'keeper', ['source'])).toBe(true)
    expect(readRestaurantLegacyMerges(db)).toEqual([
      { sourceId: 'old-alias', sourceName: 'Farine 1 kg', keeperId: 'keeper', keeperName: 'Farine' }
    ])
    keepRestaurantLegacyMerge(db, 'old-alias')
    expect(readRestaurantLegacyMerges(db)).toEqual([])
    expect(
      db.prepare("SELECT mergedInto FROM restaurantProducts WHERE id = 'old-alias'").get()
    ).toEqual({
      mergedInto: 'keeper'
    })
  })
})
