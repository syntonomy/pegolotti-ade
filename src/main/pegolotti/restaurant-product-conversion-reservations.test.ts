import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'
import { writeSupplierOrders } from './supplier-orders'

const suppliers = [
  { id: 'bullays', name: 'Fournisseur A', description: '' },
  { id: 'metro', name: 'Fournisseur B', description: '' },
  { id: 'halal-food-service', name: 'Fournisseur C', description: '' }
] as const

function withPurchases(
  run: (storage: SupplierStorage, db: Database, productId: string, duplicateId: string) => void
) {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-reserved-conversions-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, suppliers)
    for (const { id } of suppliers) {
      const { scanId } = storage.catalogueProducts.begin(id)
      storage.catalogueProducts.commitPage(id, scanId, {
        nextCursor: null,
        products: [
          {
            id: 'water',
            reference: 'WATER',
            name: 'Maison A Eau 24 x 50 cl',
            brand: 'Maison A',
            packaging: '24 x 50 cl'
          }
        ]
      })
    }
    db = new Database(join(root, 'suppliers.sqlite3'))
    for (const supplierId of ['bullays', 'metro'] as const) {
      writeSupplierOrders(db, supplierId, [
        {
          id: 'original-order',
          reference: 'ORDER-1',
          orderedOn: '2026-11-20',
          status: 'Livré',
          totalCents: 1200,
          currency: 'EUR',
          detailsStatus: 'available',
          lines: [
            {
              name: 'Maison A Eau 24 x 50 cl',
              reference: 'WATER',
              quantity: 1,
              unitPriceCents: 1200,
              totalCents: 1200,
              taxBasis: 'HT'
            }
          ]
        }
      ])
    }
    db.exec(`INSERT INTO restaurantProducts(id,name,searchName,unit,createdAt,nameOrigin) VALUES
      ('source','Eau source','eau source','l','2026-11-20','manual'),
      ('duplicate','Eau homologue','eau homologue','l','2026-11-20','manual')`)
    for (const [supplierId, productId] of [
      ['bullays', 'source'],
      ['metro', 'duplicate']
    ]) {
      db.prepare(`INSERT INTO restaurantProductOffers
        (id,productId,supplierId,supplierProductId,kind,quantityPerPack,linkedAt,offerWhenLinked,provenance)
        SELECT ?,?,supplierId,id,'exact',12,'2026-11-20',document,'purchase'
        FROM supplierCatalogueProducts WHERE supplierId=? AND id='water'`).run(
        `legacy-${productId}`,
        productId,
        supplierId
      )
    }
    storage.restaurantStore.invalidatePurchases()
    storage.restaurantStore.listProducts()
    run(storage, db, 'source', 'duplicate')
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
}

function expectOriginalPurchases(db: Database) {
  expect(
    db
      .prepare(`SELECT supplierId, totalCents, linesJson FROM supplierOrders ORDER BY supplierId`)
      .all()
  ).toEqual([
    {
      supplierId: 'bullays',
      totalCents: 1200,
      linesJson:
        '[{"name":"Maison A Eau 24 x 50 cl","reference":"WATER","quantity":1,"unitPriceCents":1200,"totalCents":1200,"taxBasis":"HT"}]'
    },
    {
      supplierId: 'metro',
      totalCents: 1200,
      linesJson:
        '[{"name":"Maison A Eau 24 x 50 cl","reference":"WATER","quantity":1,"unitPriceCents":1200,"totalCents":1200,"taxBasis":"HT"}]'
    }
  ])
}

it.each([
  { field: 'candidate', manual: false, quantity: 12 },
  { field: 'match', manual: false, quantity: 12 },
  { field: 'candidate', manual: true, quantity: 12 }
])(
  'keeps the purchased pack quantity under a $field conversion reservation (manual=$manual)',
  ({ field, manual, quantity }) => {
    withPurchases((storage, db, productId, duplicateId) => {
      const store = storage.restaurantStore
      expect(productId).not.toBe(duplicateId)
      if (manual) {
        store.linkOffer({
          productId: duplicateId,
          supplierId: 'metro',
          supplierProductId: 'water',
          kind: 'exact',
          relationship: 'identique',
          quantityPerPack: 12
        })
      }
      const reference = storage.catalogueProducts.product('bullays', 'water')!
      const offer = storage.catalogueProducts.product('metro', 'water')!
      const reservation = 'Unité de prix du lot ou de la bouteille à attester avant comparaison.'
      const { revision } = store.productProposals.record({
        uid: 'reserved-review',
        botId: 'products',
        productId,
        newItem: true,
        candidates: [
          {
            supplierId: 'metro',
            supplierProductId: 'water',
            kind: 'identique',
            evidence: 'Même marque et eau, 24 bouteilles de 50 cl.',
            ...(field === 'candidate' && { conversionReservation: reservation })
          }
        ]
      })
      const result = store.productProposals.applyReviewed('reserved-review', revision, [
        {
          reference,
          offer,
          relationship: 'identique',
          authorizedSuppliers: ['bullays', 'metro'],
          ...(field === 'match' && { conversionReservation: reservation })
        }
      ])
      expect(result.a_verifier).toEqual([])
      expect(result.appliques).toMatchObject([{ supplierId: 'metro', quantityPerPack: quantity }])
      expect(store.product(duplicateId)?.product.id).toBe(productId)
      expect(
        db
          .prepare(
            `SELECT quantityPerPack,provenance FROM restaurantProductOffers WHERE supplierId='metro' AND supplierProductId='water' AND endedAt IS NULL`
          )
          .get()
      ).toEqual({ quantityPerPack: quantity, provenance: manual ? 'manual' : 'purchase' })
      expect(
        db
          .prepare(
            'SELECT COUNT(*) AS archived FROM restaurantProductOffers WHERE endedAt IS NOT NULL'
          )
          .get()
      ).toEqual({ archived: manual ? 1 : 0 })
      expectOriginalPurchases(db)
    })
  }
)

it('repairs only the owning bot’s unresolved accepted catalogue conversions in place and preserves later decisions', () => {
  withPurchases((storage, db, productId) => {
    const proposals = storage.restaurantStore.productProposals
    const snapshot = (id: string, supplierId: PegolottiLiveSupplierId) =>
      JSON.stringify({ id, supplierId, packaging: '24 x 50 cl' })
    const seed = (
      id: string,
      options: {
        supplierId?: PegolottiLiveSupplierId
        botId?: string
        provenance?: string
        disposition?: string
        published?: boolean
      } = {}
    ) => {
      const supplierId = options.supplierId ?? 'metro'
      const { revision } = proposals.record({
        uid: id,
        botId: options.botId ?? 'products',
        productId,
        newItem: true,
        candidates: [
          {
            supplierId,
            supplierProductId: id,
            kind: 'identique',
            evidence: 'Même eau et format documentés.\nConversion à vérifier Unité vendue inconnue.'
          }
        ]
      })
      db.prepare(`INSERT INTO restaurantProductOffers
        (id,productId,supplierId,supplierProductId,kind,relationship,quantityPerPack,linkedAt,offerWhenLinked,provenance)
        VALUES (?, ?, ?, ?, 'exact','identique',12,'2026-11-20T12:00:00Z',?,?)`).run(
        `link-${id}`,
        productId,
        supplierId,
        id,
        snapshot(id, supplierId),
        options.provenance ?? 'catalogue'
      )
      db.prepare(
        `UPDATE restaurantProductProposalCandidates SET acceptedLinkId=?,disposition=?,conversionReservation=NULL,decidedAt='2026-11-20T12:00:00Z' WHERE uid=? AND revision=?`
      ).run(`link-${id}`, options.disposition ?? null, id, revision)
      if (options.published !== false) {
        proposals.bindNativeVersion(id, revision, 1)
      }
    }
    seed('legacy')
    seed('manual', { provenance: 'manual' })
    seed('purchase', { provenance: 'purchase' })
    seed('refused', { disposition: 'rejected' })
    seed('other-bot', { botId: 'other-products' })
    seed('unauthorized', { supplierId: 'halal-food-service' })
    seed('unpublished', { published: false })
    seed('superseded')
    const newer = proposals.record({
      uid: 'newer-proof',
      botId: 'other-products',
      productId,
      newItem: true,
      candidates: [
        {
          supplierId: 'metro',
          supplierProductId: 'superseded',
          kind: 'identique',
          evidence:
            'Unité vendue confirmée. Ancienne note levée :\nConversion à vérifier Unité vendue inconnue.'
        }
      ]
    })
    db.prepare(
      `UPDATE restaurantProductProposalCandidates SET acceptedLinkId='link-superseded',decidedAt='2026-11-21T12:00:00Z' WHERE uid='newer-proof'`
    ).run()
    proposals.bindNativeVersion('newer-proof', newer.revision, 1)
    db.prepare(`UPDATE restaurantProductDefaultReferences
      SET id=100,offerLinkId='link-legacy',offerDocument=? WHERE productId=? AND endedAt IS NULL`).run(
      snapshot('legacy', 'metro'),
      productId
    )
    expect(proposals.repairReviewedConversions('products', ['metro'])).toMatchObject([
      {
        uid: 'legacy',
        revision: 1,
        supplierId: 'metro',
        supplierProductId: 'legacy',
        linkId: 'link-legacy'
      }
    ])
    expect(
      db
        .prepare(
          `SELECT id,quantityPerPack,endedAt,offerWhenLinked FROM restaurantProductOffers WHERE id='link-legacy'`
        )
        .get()
    ).toEqual({
      id: 'link-legacy',
      quantityPerPack: null,
      endedAt: null,
      offerWhenLinked: '{"id":"legacy","supplierId":"metro","packaging":"24 x 50 cl"}'
    })
    expect(
      db
        .prepare(
          `SELECT id,offerLinkId,endedAt,offerDocument FROM restaurantProductDefaultReferences WHERE id=100`
        )
        .get()
    ).toEqual({
      id: 100,
      offerLinkId: 'link-legacy',
      endedAt: null,
      offerDocument: '{"id":"legacy","supplierId":"metro","packaging":"24 x 50 cl"}'
    })
    expect(
      db
        .prepare(
          `SELECT id,quantityPerPack FROM restaurantProductOffers WHERE id LIKE 'link-%' AND id<>'link-legacy' ORDER BY id`
        )
        .all()
    ).toEqual([
      { id: 'link-manual', quantityPerPack: 12 },
      { id: 'link-other-bot', quantityPerPack: 12 },
      { id: 'link-purchase', quantityPerPack: 12 },
      { id: 'link-refused', quantityPerPack: 12 },
      { id: 'link-superseded', quantityPerPack: 12 },
      { id: 'link-unauthorized', quantityPerPack: 12 },
      { id: 'link-unpublished', quantityPerPack: 12 }
    ])
    expect(proposals.repairReviewedConversions('products', ['metro'])).toEqual([])
    expectOriginalPurchases(db)
  })
})

it('restores the whole-carton quantity a purchase proved after a catalogue link erased it', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-restored-pack-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, suppliers)
    const { scanId } = storage.catalogueProducts.begin('bullays')
    storage.catalogueProducts.commitPage('bullays', scanId, {
      nextCursor: null,
      products: [
        { id: '2791', reference: '01528/24', name: 'PERRIER BTE 33CL X24', amountCents: 1104 },
        { id: '2792', reference: '01529/24', name: 'SPRITE BTE 33CL X24', amountCents: 1320 }
      ]
    })
    db = new Database(join(root, 'suppliers.sqlite3'))
    db.exec(`INSERT INTO restaurantProducts(id,name,searchName,unit,createdAt,nameOrigin) VALUES
      ('perrier','Perrier','perrier','l','2026-11-20','manual'),
      ('sprite','Sprite','sprite','l','2026-11-20','manual')`)
    for (const [id, productId, supplierProductId, quantity, provenance, endedAt] of [
      ['perrier-purchase', 'perrier', '2791', 7.92, 'purchase', '2026-12-09'],
      ['perrier-agent', 'perrier', '2791', null, 'catalogue', null],
      ['sprite-purchase', 'sprite', '2792', 0.33, 'purchase', '2026-12-09'],
      ['sprite-agent', 'sprite', '2792', null, 'catalogue', null]
    ] as const) {
      db.prepare(`INSERT INTO restaurantProductOffers
        (id,productId,supplierId,supplierProductId,kind,quantityPerPack,linkedAt,endedAt,offerWhenLinked,provenance)
        SELECT ?,?,supplierId,id,'exact',?,?,?,document,?
        FROM supplierCatalogueProducts WHERE supplierId='bullays' AND id=?`).run(
        id,
        productId,
        quantity,
        provenance === 'purchase' ? '2026-11-20' : '2026-12-09',
        endedAt,
        provenance,
        supplierProductId
      )
    }
    storage.restaurantStore.productProposals.repairReviewedConversions('products', ['bullays'])
    expect(
      db
        .prepare(
          `SELECT id,quantityPerPack FROM restaurantProductOffers WHERE endedAt IS NULL ORDER BY id`
        )
        .all()
    ).toEqual([
      { id: 'perrier-agent', quantityPerPack: 7.92 },
      { id: 'sprite-agent', quantityPerPack: null }
    ])
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
})
