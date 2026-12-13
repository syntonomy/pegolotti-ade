import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'
import type { ReviewedStoreMatch } from './restaurant-product-reviewed-matches'
import { ReviewedRestaurantMatchStale } from './restaurant-product-match-evidence'

function withRenewedReference(
  run: (
    storage: SupplierStorage,
    productId: string,
    match: ReviewedStoreMatch,
    db: Database
  ) => void
) {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-reference-renewal-'))
  let db: Database | undefined
  try {
    const storage = new SupplierStorage(root, [
      { id: 'bullays', name: 'Fournisseur', description: '' },
      { id: 'metro', name: 'Autre fournisseur', description: '' }
    ])
    const original = storage.catalogueProducts.begin('bullays')
    storage.catalogueProducts.commitPage('bullays', original.scanId, {
      nextCursor: null,
      products: [
        {
          id: 'old-dessert',
          reference: '005',
          name: 'DESSERT MANGUE',
          format: null,
          description: 'Dessert au mascarpone et à la mangue.'
        }
      ]
    })
    const product = storage.restaurantStore.createProduct({ name: 'Dessert mangue', unit: 'piece' })
    storage.restaurantStore.linkOffer({
      productId: product.id,
      supplierId: 'bullays',
      supplierProductId: 'old-dessert',
      kind: 'exact',
      quantityPerPack: null
    })
    const replacement = storage.catalogueProducts.begin('bullays')
    storage.catalogueProducts.commitPage('bullays', replacement.scanId, {
      nextCursor: null,
      products: [
        {
          id: 'new-dessert:0',
          reference: '005',
          name: 'DESSERT MANGUE',
          format: '130g',
          description: 'Dessert au mascarpone et à la mangue.'
        }
      ]
    })
    const details = storage.restaurantStore.product(product.id)!
    const reference = details.offers.find(({ id }) => id === details.defaultOfferLinkId)!
    const offer = storage.catalogueProducts.product('bullays', 'new-dessert:0')!
    storage.restaurantStore.productProposals.record({
      uid: 'renewal',
      botId: 'products',
      productId: product.id,
      newItem: true,
      candidates: [
        {
          supplierId: 'bullays',
          supplierProductId: offer.id,
          kind: 'identique',
          evidence: 'Même référence 005 et même recette documentée ; le poids ancien était inconnu.'
        }
      ]
    })
    db = new Database(join(root, 'suppliers.sqlite3'))
    run(
      storage,
      product.id,
      {
        reference: reference.offerWhenLinked,
        offer,
        relationship: 'identique',
        authorizedSuppliers: ['bullays', 'metro']
      },
      db
    )
  } finally {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
}

it('uses an immutable historical reference and follows the renewed supplier ID without erasing its history', () => {
  withRenewedReference((storage, productId, match, db) => {
    const result = storage.restaurantStore.productProposals.applyReviewed('renewal', 1, [match])
    expect(result.a_verifier).toEqual([])
    expect(
      result.appliques.map(({ supplierProductId, quantityPerPack }) => [
        supplierProductId,
        quantityPerPack
      ])
    ).toEqual([['new-dessert:0', null]])
    const details = storage.restaurantStore.product(productId)!
    expect(
      details.offers.find(({ id }) => id === details.defaultOfferLinkId)?.supplierProductId
    ).toBe('new-dessert:0')
    expect(
      details.offers.find(({ supplierProductId }) => supplierProductId === 'old-dessert')
    ).toMatchObject({ endedAt: null, offer: null })
    expect(
      db
        .prepare(`SELECT offer.supplierProductId, selected.endedAt IS NULL AS active,
      json_extract(selected.offerDocument, '$.format') AS format
      FROM restaurantProductDefaultReferences selected JOIN restaurantProductOffers offer ON offer.id = selected.offerLinkId
      WHERE selected.productId = ? ORDER BY selected.id`)
        .all(productId)
    ).toEqual([
      { supplierProductId: 'old-dessert', active: 0, format: null },
      { supplierProductId: 'new-dessert:0', active: 1, format: '130g' }
    ])
  })
})

it('keeps the original exact reference as the batch anchor after following its renewed default ID', () => {
  withRenewedReference((storage, productId, match) => {
    const scan = storage.catalogueProducts.begin('metro')
    storage.catalogueProducts.commitPage('metro', scan.scanId, {
      nextCursor: null,
      products: [
        {
          id: 'cross-dessert',
          reference: 'M005',
          name: 'DESSERT MANGUE',
          format: '130g',
          description: 'Dessert au mascarpone et à la mangue.'
        }
      ]
    })
    const cross = storage.catalogueProducts.product('metro', 'cross-dessert')!
    const recorded = storage.restaurantStore.productProposals.record({
      uid: 'renewal',
      botId: 'products',
      productId,
      newItem: true,
      candidates: [
        {
          supplierId: 'bullays',
          supplierProductId: match.offer.id,
          kind: 'identique',
          evidence: 'Même référence 005 et même recette documentée, poids désormais publié.'
        },
        {
          supplierId: 'metro',
          supplierProductId: cross.id,
          kind: 'identique',
          evidence: 'Même recette et produit documentés chez le second fournisseur, format 130g.'
        }
      ]
    })
    const result = storage.restaurantStore.productProposals.applyReviewed(
      'renewal',
      recorded.revision,
      [match, { ...match, offer: cross }]
    )
    expect(result.a_verifier).toEqual([])
    const details = storage.restaurantStore.product(productId)!
    expect(
      details.offers.find(({ id }) => id === details.defaultOfferLinkId)?.supplierProductId
    ).toBe('new-dessert:0')
    expect(
      details.offers
        .map(({ supplierId, supplierProductId }) => [supplierId, supplierProductId])
        .sort()
    ).toEqual([
      ['bullays', 'new-dessert:0'],
      ['bullays', 'old-dessert'],
      ['metro', 'cross-dessert']
    ])
  })
})

it('raises a retryable stale error for changed live facts or an altered historical snapshot without creating a business issue', () => {
  withRenewedReference((storage, productId, match) => {
    for (const changed of [
      { ...match, offer: { ...match.offer, format: '140g' } },
      { ...match, reference: { ...match.reference!, format: '200g' } }
    ]) {
      expect(() =>
        storage.restaurantStore.productProposals.applyReviewed('renewal', 1, [changed])
      ).toThrow(ReviewedRestaurantMatchStale)
    }
    const details = storage.restaurantStore.product(productId)!
    expect(
      details.offers.find(({ id }) => id === details.defaultOfferLinkId)?.supplierProductId
    ).toBe('old-dessert')
    expect(storage.restaurantStore.productProposals.review('renewal')?.candidates).toMatchObject([
      {
        decision: 'pending',
        evidence: 'Même référence 005 et même recette documentée ; le poids ancien était inconnu.'
      }
    ])
  })
})
