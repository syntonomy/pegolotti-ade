import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { PegolottiOrderLine } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'
import { projectRestaurantOrderLineLinks } from './restaurant-order-line-links'
import { readSupplierPurchases } from './supplier-purchase-documents'
import { writeSupplierOrders } from './supplier-orders'

const supplier = 'connector-1234567890abcdef'
const rawName = 'FANTA CITRON UE BTE33CL X24'

function withLegacyAliases(
  run: (storage: SupplierStorage, db: Database, ids: { current: string; former: string }) => void,
  formerIdentity: unknown[] = [
    supplier,
    'purchase',
    null,
    null,
    '["l",0.33,1]',
    'fanta citron ue bte33cl x24'
  ]
) {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-purchase-aliases-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, [
      { id: supplier, name: 'Fournisseur', description: '' }
    ])
    const { scanId } = storage.catalogueProducts.begin(supplier)
    storage.catalogueProducts.commitPage(supplier, scanId, {
      nextCursor: null,
      products: [{ id: 'other', name: 'Autre boisson citron 24 x 33 cl' }]
    })
    const former = storage.restaurantStore.createProduct({ name: 'Ancien article', unit: 'l' })
    const current = storage.restaurantStore.createProduct({ name: 'Article actuel', unit: 'l' })
    db = new Database(join(root, 'suppliers.sqlite3'))
    db.prepare(`UPDATE restaurantProducts SET name='Fanta citron ue bte33cl',
      nameOrigin='purchase', searchName='fanta citron ue bte33cl' || char(31) || id`).run()
    const line: PegolottiOrderLine = {
      name: rawName,
      reference: null,
      quantity: 2,
      unitPriceCents: 1560,
      totalCents: 3120,
      taxBasis: 'HT'
    }
    writeSupplierOrders(db, supplier, [
      {
        id: 'purchase',
        reference: 'ORDER-1',
        orderedOn: '2026-10-20',
        status: 'Livré',
        totalCents: 3120,
        currency: 'EUR',
        detailsStatus: 'available',
        lines: [line]
      }
    ])
    const remember = db.prepare('INSERT INTO restaurantPurchaseProductKeys VALUES (?, ?, ?)')
    remember.run(JSON.stringify(formerIdentity), former.id, supplier)
    remember.run(
      JSON.stringify([
        supplier,
        'purchase',
        null,
        null,
        '["l",7.92,24]',
        'fanta citron ue bte33cl x24'
      ]),
      current.id,
      supplier
    )
    projectRestaurantOrderLineLinks(db, readSupplierPurchases(db).purchases)
    storage.restaurantStore.invalidatePurchases()
    run(storage, db, { current: current.id, former: former.id })
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
}

it('unifies historical pack-parser aliases around their immutable current purchase without inventing a catalogue reference', () => {
  withLegacyAliases((storage, db, ids) => {
    const store = storage.restaurantStore
    expect(store.listProducts().map(({ id }) => id)).toEqual([ids.current])
    expect(store.product(ids.former)?.product.id).toBe(ids.current)
    expect(store.product(ids.current)?.offers).toEqual([])
    expect(store.product(ids.current)?.history).toEqual([])
    expect(
      db
        .prepare('SELECT identity,productId FROM restaurantPurchaseProductKeys ORDER BY identity')
        .all()
    ).toEqual([
      {
        identity:
          '["connector-1234567890abcdef","purchase",null,null,"[\\"l\\",0.33,1]","fanta citron ue bte33cl x24"]',
        productId: ids.current
      },
      {
        identity:
          '["connector-1234567890abcdef","purchase",null,null,"[\\"l\\",7.92,24]","fanta citron ue bte33cl x24"]',
        productId: ids.current
      }
    ])
    expect(
      db.prepare('SELECT productId,storeQuantity FROM restaurantOrderLineLinks').all()
    ).toEqual([{ productId: ids.current, storeQuantity: 15.84 }])
    expect(db.prepare('SELECT linesJson,totalCents FROM supplierOrders').get()).toEqual({
      linesJson:
        '[{"name":"FANTA CITRON UE BTE33CL X24","reference":null,"quantity":2,"unitPriceCents":1560,"totalCents":3120,"taxBasis":"HT"}]',
      totalCents: 3120
    })
    store.invalidatePurchases()
    expect(store.listProducts().map(({ id }) => id)).toEqual([ids.current])
  })
})

it('keeps distinct source identifiers, recipes, brands and unproved pack changes separate', () => {
  for (const identity of [
    [supplier, 'purchase', 'OTHER-SKU', null, '["l",0.33,1]', null],
    [supplier, 'purchase', null, '05449000000001', '["l",0.33,1]', null],
    [supplier, 'purchase', null, null, '["l",0.33,1]', 'fanta orange ue bte33cl x24'],
    [supplier, 'purchase', null, null, '["l",0.33,1]', 'autre marque citron ue bte33cl x24'],
    [supplier, 'purchase', null, null, '["l",0.33,1]', 'fanta citron ue bte33cl x12'],
    [supplier, 'purchase', null, null, '["l",99,1]', 'fanta citron ue bte33cl x24']
  ]) {
    withLegacyAliases((storage, _db, ids) => {
      expect(
        storage.restaurantStore
          .listProducts()
          .map(({ id }) => id)
          .sort()
      ).toEqual([ids.current, ids.former].sort())
    }, identity)
  }
})

it('preserves explicit article choices, rejected proposals, and stock on a historical alias', () => {
  for (const protection of ['manual-name', 'rejected-proposal', 'stock'] as const) {
    withLegacyAliases((storage, db, ids) => {
      if (protection === 'manual-name') {
        db.prepare("UPDATE restaurantProducts SET nameOrigin='manual' WHERE id=?").run(ids.former)
      } else if (protection === 'stock') {
        db.prepare(`INSERT INTO restaurantInventoryObservations VALUES
          ('count', ?, 'stock-identity', 1, 2000000, '2026-12-01', '2026-12-01', 'counted')`).run(
          ids.former
        )
      } else {
        const { revision } = storage.restaurantStore.productProposals.record({
          uid: 'refused',
          botId: 'products',
          productId: ids.former,
          newItem: true,
          candidates: [
            {
              supplierId: supplier,
              supplierProductId: 'other',
              kind: 'alternative',
              evidence: 'Alternative examinée puis refusée explicitement par le restaurateur.'
            }
          ]
        })
        storage.restaurantStore.productProposals.decide({
          uid: 'refused',
          profileId: 'local-default',
          revision,
          supplierId: supplier,
          supplierProductId: 'other',
          decision: 'rejected'
        })
      }
      storage.restaurantStore.invalidatePurchases()
      expect(
        storage.restaurantStore
          .listProducts()
          .map(({ id }) => id)
          .sort()
      ).toEqual([ids.current, ids.former].sort())
      expect(storage.restaurantStore.product(ids.former)?.product.id).toBe(ids.former)
    })
  }
})
