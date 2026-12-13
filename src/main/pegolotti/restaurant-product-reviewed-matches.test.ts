import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import type { ReviewedStoreMatch } from './restaurant-product-reviewed-matches'
import { SupplierStorage } from './supplier-storage'

const suppliers = [
  { id: 'bullays', name: 'Fournisseur A', description: '' },
  { id: 'metro', name: 'Fournisseur B', description: '' }
] as const

function withCatalogue(run: (storage: SupplierStorage, db: Database) => void) {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-reviewed-matches-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, suppliers)
    for (const { id } of suppliers) {
      const { scanId } = storage.catalogueProducts.begin(id)
      storage.catalogueProducts.commitPage(id, scanId, {
        nextCursor: null,
        products: [
          {
            id: 'cherry',
            name: 'Boisson cerise 24 x 33 cl',
            brand: 'Maison A',
            packaging: '24 x 33 cl'
          },
          {
            id: 'other',
            name: 'Boisson cerise 24 x 33 cl',
            brand: 'Maison B',
            packaging: '24 x 33 cl'
          }
        ]
      })
    }
    db = new Database(join(root, 'suppliers.sqlite3'))
    run(storage, db)
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
}

function apply(
  storage: SupplierStorage,
  productId: string,
  matches: Omit<ReviewedStoreMatch, 'authorizedSuppliers'>[]
) {
  const { revision } = storage.restaurantStore.productProposals.record({
    uid: 'review',
    botId: 'products',
    productId,
    newItem: true,
    candidates: matches.map(({ offer, relationship }) => ({
      supplierId: offer.supplierId,
      supplierProductId: offer.id,
      kind: relationship,
      evidence: 'Marque et recette concordantes, quantité et format vérifiés dans les catalogues.'
    }))
  })
  return storage.restaurantStore.productProposals.applyReviewed(
    'review',
    revision,
    matches.map((match) => ({ ...match, authorizedSuppliers: ['bullays', 'metro'] }))
  )
}

it('applies reviewed identities, reattests obsolete conversions and keeps another brand as a separate alternative', () => {
  withCatalogue((storage, db) => {
    const store = storage.restaurantStore
    const product = store.createProduct({ name: 'Boisson cerise', unit: 'l' })
    const duplicate = store.createProduct({ name: 'Boisson cerise autre fournisseur', unit: 'l' })
    const other = store.createProduct({ name: 'Autre marque cerise', unit: 'l' })
    store.linkOffer({
      productId: product.id,
      supplierId: 'bullays',
      supplierProductId: 'cherry',
      kind: 'exact',
      quantityPerPack: 0.33
    })
    store.linkOffer({
      productId: duplicate.id,
      supplierId: 'metro',
      supplierProductId: 'cherry',
      kind: 'exact',
      quantityPerPack: 7.92
    })
    store.linkOffer({
      productId: other.id,
      supplierId: 'metro',
      supplierProductId: 'other',
      kind: 'exact',
      quantityPerPack: 7.92
    })
    db.prepare(`UPDATE supplierCatalogueProducts SET document = json_set(document,
      '$.brand', NULL, '$.name', 'Maison A Boisson cerise 24 x 33 cl')
      WHERE supplierId = 'metro' AND id = 'cherry'`).run()
    const reference = storage.catalogueProducts.product('bullays', 'cherry')!
    const matching = storage.catalogueProducts.product('metro', 'cherry')!
    const alternative = storage.catalogueProducts.product('metro', 'other')!
    const legacy = store.productProposals.record({
      uid: 'old-article-review',
      botId: 'old-products',
      productId: duplicate.id,
      newItem: true,
      candidates: [
        {
          supplierId: 'metro',
          supplierProductId: 'cherry',
          kind: 'identique',
          evidence: 'Identité et conditionnement documentés sur l’ancien article.'
        }
      ]
    })
    store.productProposals.bindNativeVersion('old-article-review', legacy.revision, 1)
    store.setReplacementRules({ brand: 'any-brand', size: 'close-size' })
    const result = apply(storage, product.id, [
      { reference, offer: reference, relationship: 'identique' },
      { reference, offer: matching, relationship: 'identique' },
      { reference, offer: alternative, relationship: 'alternative' }
    ])
    expect(result.a_verifier).toEqual([])
    expect(store.product(duplicate.id)?.product.id).toBe(product.id)
    expect(store.productProposals.review('old-article-review')).toMatchObject({
      productId: duplicate.id,
      canonicalProductId: product.id,
      candidates: [{ decision: 'accepted' }]
    })
    expect(store.productProposals.pendingForProducts([product.id])).toEqual([])
    expect(store.productProposals.pendingNativeItems(product.id)).toContain('old-article-review')
    expect(store.product(other.id)?.product.id).toBe(other.id)
    expect(
      store
        .product(product.id)
        ?.offers.map(({ supplierId, supplierProductId, kind, quantityPerPack }) => [
          supplierId,
          supplierProductId,
          kind,
          quantityPerPack
        ])
        .sort()
    ).toEqual([
      ['bullays', 'cherry', 'exact', 7.92],
      ['metro', 'cherry', 'exact', 7.92],
      ['metro', 'other', 'alternative', 7.92]
    ])
    expect(
      store.product(product.id)?.history.some(({ quantityPerPack }) => quantityPerPack === 0.33)
    ).toBe(true)
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM restaurantProductDefaultReferences').get()?.count
    ).toBe(4)
    const linked = store
      .product(product.id)!
      .offers.find(
        ({ supplierId, supplierProductId }) =>
          supplierId === 'metro' && supplierProductId === 'cherry'
      )!
    store.withdrawLink(product.id, linked.id)
    const retry = apply(storage, product.id, [
      { reference, offer: matching, relationship: 'identique' }
    ])
    expect(retry.appliques).toEqual([])
    expect(
      store
        .product(product.id)
        ?.offers.some(
          ({ supplierId, supplierProductId }) =>
            supplierId === 'metro' && supplierProductId === 'cherry'
        )
    ).toBe(false)
  })
})

it('leaves contradictory identities and protected stock unchanged with explicit unresolved receipts', () => {
  withCatalogue((storage, db) => {
    const store = storage.restaurantStore
    const product = store.createProduct({ name: 'Boisson du magasin', unit: 'l' })
    const duplicate = store.createProduct({ name: 'Boisson avec inventaire', unit: 'l' })
    store.linkOffer({
      productId: product.id,
      supplierId: 'bullays',
      supplierProductId: 'cherry',
      kind: 'exact',
      quantityPerPack: 7.92
    })
    store.linkOffer({
      productId: duplicate.id,
      supplierId: 'metro',
      supplierProductId: 'cherry',
      kind: 'exact',
      quantityPerPack: 7.92
    })
    db.prepare(`INSERT INTO restaurantInventoryObservations VALUES
      ('count', ?, 'stock-identity', 1, 2000000, '2026-12-01', '2026-12-01', 'counted')`).run(
      duplicate.id
    )
    const reference = storage.catalogueProducts.product('bullays', 'cherry')!
    db.prepare(`UPDATE supplierCatalogueProducts SET document = json_set(document,
      '$.brand', NULL, '$.name', 'Autre marque Boisson cerise 24 x 33 cl')
      WHERE supplierId = 'metro' AND id = 'other'`).run()
    const result = apply(storage, product.id, [
      {
        reference,
        offer: storage.catalogueProducts.product('metro', 'cherry')!,
        relationship: 'identique'
      },
      {
        reference,
        offer: storage.catalogueProducts.product('metro', 'other')!,
        relationship: 'identique'
      }
    ])
    expect(result.appliques).toEqual([])
    expect(result.a_verifier.map(({ supplierProductId }) => supplierProductId)).toEqual([
      'cherry',
      'other'
    ])
    expect(result.a_verifier.every(({ reason }) => reason.length > 10)).toBe(true)
    expect(
      db
        .prepare(
          'SELECT productId, quantityMicros, attestation FROM restaurantInventoryObservations'
        )
        .all()
    ).toEqual([{ productId: duplicate.id, quantityMicros: 2000000, attestation: 'counted' }])
    expect(store.product(duplicate.id)?.product.id).toBe(duplicate.id)
    expect(store.product(product.id)?.offers.map(({ supplierId }) => supplierId)).toEqual([
      'bullays'
    ])
    expect(
      store.productProposals
        .review('review')
        ?.candidates.every(({ evidence }) => evidence.includes('À vérifier'))
    ).toBe(true)
  })
})

it('unifies a documented commercial identity while keeping an unproven sale-unit conversion null', () => {
  withCatalogue((storage) => {
    const store = storage.restaurantStore
    const product = store.createProduct({ name: 'Boisson habituelle', unit: 'l' })
    const duplicate = store.createProduct({ name: 'Boisson autre fournisseur', unit: 'l' })
    store.linkOffer({
      productId: product.id,
      supplierId: 'bullays',
      supplierProductId: 'cherry',
      kind: 'exact',
      quantityPerPack: 0.33
    })
    store.linkOffer({
      productId: duplicate.id,
      supplierId: 'metro',
      supplierProductId: 'cherry',
      kind: 'exact',
      quantityPerPack: 7.92
    })
    const { scanId } = storage.catalogueProducts.begin('bullays')
    storage.catalogueProducts.commitPage('bullays', scanId, {
      nextCursor: null,
      products: [
        {
          id: 'cherry',
          name: 'Boisson cerise 24 x 33 cl',
          brand: 'Maison A',
          packaging: '24 x 33 cl',
          prices: [{ fulfillment: 'delivery', amountCents: 1350, taxBasis: 'HT', priceBasis: null }]
        }
      ]
    })
    const reference = storage.catalogueProducts.product('bullays', 'cherry')!
    const receipt = apply(storage, product.id, [
      { reference, offer: reference, relationship: 'identique' },
      {
        reference,
        offer: storage.catalogueProducts.product('metro', 'cherry')!,
        relationship: 'identique'
      }
    ])
    expect(receipt.a_verifier).toEqual([])
    expect(store.product(duplicate.id)?.product.id).toBe(product.id)
    expect(
      store
        .product(product.id)
        ?.offers.map(({ supplierId, quantityPerPack }) => [supplierId, quantityPerPack])
        .sort()
    ).toEqual([
      ['bullays', null],
      ['metro', 7.92]
    ])
    expect(receipt.appliques[0]).toMatchObject({ quantityPerPack: null })
    expect(
      store.product(product.id)?.history.some(({ quantityPerPack }) => quantityPerPack === 0.33)
    ).toBe(true)
  })
})

it('keeps one proposal revision while only the wording of its proof changes', () => {
  withCatalogue((storage) => {
    const proposals = storage.restaurantStore.productProposals
    const product = storage.restaurantStore.createProduct({ name: 'Boisson cerise', unit: 'l' })
    const record = (evidence: string, kind: 'identique' | 'alternative' = 'identique') =>
      proposals.record({
        uid: 'stable-proof',
        botId: 'products',
        productId: product.id,
        newItem: true,
        candidates: [{ supplierId: 'metro', supplierProductId: 'cherry', kind, evidence }]
      })
    expect(record('Commande CM101 ligne 2.')).toMatchObject({ revision: 1, changed: true })
    expect(record('Commande CM102 ligne 4.')).toMatchObject({ revision: 1, changed: false })
    expect(proposals.review('stable-proof')?.candidates[0]?.evidence).toBe(
      'Commande CM102 ligne 4.'
    )
    expect(record('Commande CM102 ligne 4.', 'alternative')).toMatchObject({ revision: 2 })
  })
})

it('keeps two articles apart when another packaging changes the weight of a single item', () => {
  withCatalogue((storage, db) => {
    const store = storage.restaurantStore
    const small = store.createProduct({ name: 'Pain burger 55 g', unit: 'piece' })
    const large = store.createProduct({ name: 'Pain burger 83 g', unit: 'piece' })
    for (const [supplierId, name] of [
      ['bullays', 'Pain burger sésame 48 x 55 g'],
      ['metro', 'Pain burger sésame 30 x 83 g']
    ] as const) {
      db.prepare(`UPDATE supplierCatalogueProducts SET document = json_set(document,
        '$.name', ?, '$.packaging', NULL) WHERE supplierId = ? AND id = 'cherry'`).run(
        name,
        supplierId
      )
    }
    store.linkOffer({
      productId: small.id,
      supplierId: 'bullays',
      supplierProductId: 'cherry',
      kind: 'exact',
      quantityPerPack: 48
    })
    store.linkOffer({
      productId: large.id,
      supplierId: 'metro',
      supplierProductId: 'cherry',
      kind: 'exact',
      quantityPerPack: 30
    })
    const result = apply(storage, small.id, [
      {
        reference: storage.catalogueProducts.product('bullays', 'cherry')!,
        offer: storage.catalogueProducts.product('metro', 'cherry')!,
        relationship: 'autre_conditionnement'
      }
    ])
    expect(result.a_verifier.map(({ reason }) => reason)).toEqual([
      'Le poids ou le volume unitaire diffère (0.055 kg contre 0.083 kg) : les deux articles restent distincts.'
    ])
    expect(store.product(large.id)?.product.id).toBe(large.id)
  })
})

it('closes a proposal whose only open entries are replacement suggestions', () => {
  withCatalogue((storage) => {
    const proposals = storage.restaurantStore.productProposals
    const product = storage.restaurantStore.createProduct({ name: 'Boisson cerise', unit: 'l' })
    const record = (kind: 'alternative' | 'autre_conditionnement') =>
      proposals.record({
        uid: `suggestions-${kind}`,
        botId: 'products',
        productId: product.id,
        newItem: true,
        candidates: [
          { supplierId: 'metro', supplierProductId: 'other', kind, evidence: 'À vérifier.' }
        ]
      })
    for (const kind of ['alternative', 'autre_conditionnement'] as const) {
      proposals.bindNativeVersion(`suggestions-${kind}`, record(kind).revision, 1)
    }
    expect(proposals.pendingNativeItems(product.id)).toEqual(['suggestions-alternative'])
  })
})

it('keeps a replacement of another brand aside when the owner asked for the same brand', () => {
  withCatalogue((storage) => {
    const store = storage.restaurantStore
    const product = store.createProduct({ name: 'Boisson cerise', unit: 'l' })
    store.linkOffer({
      productId: product.id,
      supplierId: 'bullays',
      supplierProductId: 'cherry',
      kind: 'exact',
      quantityPerPack: 7.92
    })
    store.setReplacementRules({ brand: 'same-brand', size: 'close-size' })
    const result = apply(storage, product.id, [
      {
        reference: storage.catalogueProducts.product('bullays', 'cherry')!,
        offer: storage.catalogueProducts.product('metro', 'other')!,
        relationship: 'alternative'
      }
    ])
    expect(result.a_verifier.map(({ reason }) => reason)).toEqual([
      'Vos règles de remplacement demandent la même marque.'
    ])
    expect(store.product(product.id)?.offers.map(({ supplierId }) => supplierId)).toEqual([
      'bullays'
    ])
  })
})
