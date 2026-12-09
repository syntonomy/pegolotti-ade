import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'
import { createStoreProduct, readProduct } from './restaurant-store-records'
import { linkRestaurantStoreOffer } from './restaurant-store-links-write'
import { readRestaurantCommercialProductTargets } from './restaurant-product-commercial-identity'

function withCommercialProducts(
  run: (storage: SupplierStorage, db: Database, ids: string[]) => void
) {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-commercial-identity-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, [
      { id: 'bullays', name: 'Fournisseur A', description: '' },
      { id: 'metro', name: 'Fournisseur B', description: '' }
    ])
    for (const supplier of ['bullays', 'metro'] as const) {
      const { scanId } = storage.catalogueProducts.begin(supplier)
      storage.catalogueProducts.commitPage(supplier, scanId, {
        nextCursor: null,
        products: [
          {
            id: 'slim',
            name: 'Coca Cola Cherry SLIM 24 x 33cl',
            brand: 'Coca Cola',
            packaging: '24 x 33cl',
            attributes: [
              {
                name: 'Description longue',
                value:
                  'Description La boisson classique halal sans alcool Coca Cola CHERRY est chez halal Food service Trouvez chez Halal Food le coca cola au bon gout de cerise . La boisson halal sans alcool la plus connue et bue au monde.'
              }
            ]
          },
          {
            id: 'bte',
            name: 'COCA COLA CHERRY BTE 33CL_X24',
            attributes: [{ name: 'GTIN', value: '5449000100001' }]
          },
          {
            id: 'ue',
            name: 'COCA COLA CHERRY SLIM UE 33CL X24',
            attributes: [{ name: 'GTIN', value: '5449000100002' }]
          },
          { id: 'zero', name: 'Coca Cola Cherry Zero 24 x 33cl', brand: 'Coca Cola' },
          { id: 'pepsi', name: 'Pepsi Cherry 24 x 33cl', brand: 'Pepsi' },
          { id: 'float', name: 'Coca Cola Cherry Float 24 x 33cl', brand: 'Coca Cola' }
        ]
      })
    }
    db = new Database(join(root, 'suppliers.sqlite3'))
    const ids: string[] = []
    for (const [supplier, reference] of [
      ['bullays', 'slim'],
      ['metro', 'bte'],
      ['metro', 'ue'],
      ['bullays', 'zero'],
      ['bullays', 'pepsi'],
      ['bullays', 'float']
    ] as const) {
      const product = createStoreProduct(db, { name: reference, unit: 'l' })
      linkRestaurantStoreOffer(
        db,
        readProduct(db, product.id)!,
        {
          productId: product.id,
          supplierId: supplier,
          supplierProductId: reference,
          kind: 'exact',
          quantityPerPack: null
        },
        'catalogue'
      )
      db.prepare("UPDATE restaurantProducts SET nameOrigin='purchase' WHERE id=?").run(product.id)
      db.prepare("UPDATE restaurantProductOffers SET provenance='purchase' WHERE productId=?").run(
        product.id
      )
      ids.push(product.id)
    }
    storage.restaurantStore.invalidatePurchases()
    run(storage, db, ids)
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
}

it('groups a branded recipe across can presentations and distinct trade codes, without grouping another recipe or brand', () => {
  withCommercialProducts((storage, db, ids) => {
    storage.restaurantStore.reconcilePurchases()
    expect(
      storage.restaurantStore
        .listProducts()
        .map(({ id }) => id)
        .sort()
    ).toEqual([ids[0], ids[3], ids[4], ids[5]].sort())
    expect(storage.restaurantStore.product(ids[1]!)?.product.id).toBe(ids[0])
    expect(storage.restaurantStore.product(ids[2]!)?.product.id).toBe(ids[0])
    expect(storage.restaurantStore.product(ids[0]!)?.product.name).toBe('Coca Cola Cherry')
    storage.restaurantStore.invalidatePurchases()
    storage.restaurantStore.reconcilePurchases()
    expect(storage.restaurantStore.product(ids[0]!)?.product.name).toBe('Coca Cola Cherry')
    expect(
      storage.restaurantStore
        .product(ids[0]!)
        ?.offers.map(({ supplierId, supplierProductId, quantityPerPack }) => [
          supplierId,
          supplierProductId,
          quantityPerPack
        ])
        .sort()
    ).toEqual([
      ['bullays', 'slim', null],
      ['metro', 'bte', null],
      ['metro', 'ue', null]
    ])
    expect(
      db
        .prepare(
          "SELECT json_extract(offerWhenLinked,'$.attributes[0].value') AS gtin FROM restaurantProductOffers WHERE supplierId='metro' ORDER BY supplierProductId"
        )
        .all()
    ).toEqual([{ gtin: '5449000100001' }, { gtin: '5449000100002' }])
  })
})

it('retains contradictory alcohol-free claims when the common product title omits them', () => {
  withCommercialProducts((storage, db, ids) => {
    db.prepare(
      `UPDATE supplierCatalogueProducts SET document=json_set(document,'$.attributes',json(?)) WHERE supplierId='metro' AND id='bte'`
    ).run(JSON.stringify([{ name: 'Sans alcool', value: 'Non' }]))
    storage.restaurantStore.invalidatePurchases()
    storage.restaurantStore.reconcilePurchases()
    expect(storage.restaurantStore.product(ids[1]!)?.product.id).toBe(ids[1])
    expect(storage.restaurantStore.product(ids[0]!)?.product.id).not.toBe(ids[1])
  })
})

it('keeps contradictory recorded recipes and explicit refusals separate during automatic consolidation', () => {
  withCommercialProducts((storage, db, ids) => {
    db.prepare(`UPDATE restaurantProductOffers SET offerWhenLinked=json_set(offerWhenLinked,
      '$.attributes',json('[{"name":"GTIN","value":"5449000000996"}]'))
      WHERE supplierId='bullays' AND supplierProductId IN ('slim','pepsi')`).run()
    db.prepare(
      `UPDATE supplierCatalogueProducts SET document=json_set(document,'$.attributes',json(?)) WHERE supplierId='metro' AND id='bte'`
    ).run(JSON.stringify([{ name: 'Sans sucre', value: 'Oui' }]))
    db.prepare(
      `UPDATE supplierCatalogueProducts SET document=json_set(document,'$.attributes',json(?)) WHERE supplierId='bullays' AND id='slim'`
    ).run(JSON.stringify([{ name: 'Sans sucres', value: 'Non' }]))
    const { revision } = storage.restaurantStore.productProposals.record({
      uid: 'refused',
      botId: 'products',
      productId: ids[0]!,
      newItem: true,
      candidates: [
        {
          supplierId: 'metro',
          supplierProductId: 'ue',
          kind: 'identique',
          evidence: 'Même marque et parfum documentés.'
        }
      ]
    })
    storage.restaurantStore.productProposals.decide({
      uid: 'refused',
      profileId: 'local-default',
      revision,
      supplierId: 'metro',
      supplierProductId: 'ue',
      decision: 'rejected'
    })
    storage.restaurantStore.invalidatePurchases()
    storage.restaurantStore.reconcilePurchases()
    expect(storage.restaurantStore.listProducts()).toHaveLength(6)
    expect(
      readRestaurantCommercialProductTargets(
        db,
        storage.catalogueProducts.product('metro', 'ue')!,
        'l'
      ).map(({ productId }) => productId)
    ).toEqual([ids[2]])
  })
})

it('does not infer a manufacturer from a brand used as an ingredient in another product name', () => {
  withCommercialProducts((storage, db) => {
    const offer = {
      supplierId: 'metro' as const,
      id: 'bbq',
      name: 'Maison A Sauce barbecue 1 L',
      brand: 'Maison A',
      observedAt: '2026-12-09T12:00:00Z'
    }
    db.prepare(`INSERT INTO supplierCatalogueProducts(supplierId,id,scanId,label,keywords,document)
      VALUES ('metro','bbq','bbq','maison a sauce barbecue','barbecue',?)`).run(
      JSON.stringify(offer)
    )
    const article = createStoreProduct(db, { name: 'Sauce barbecue', unit: 'l' })
    linkRestaurantStoreOffer(db, readProduct(db, article.id)!, {
      productId: article.id,
      supplierId: 'metro',
      supplierProductId: 'bbq',
      kind: 'exact',
      quantityPerPack: null
    })
    expect(
      readRestaurantCommercialProductTargets(
        db,
        {
          ...offer,
          id: 'other-sauce',
          brand: null,
          name: 'Sauce barbecue au Maison A 1 L'
        },
        'l'
      )
    ).toEqual([])
    expect(storage.restaurantStore.product(article.id)?.offers).toHaveLength(1)
  })
})
