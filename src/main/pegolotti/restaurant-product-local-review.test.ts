import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { PegolottiStoreReviewConclusion } from '../../shared/pegolotti-store-review'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'
import { mergeRestaurantStoreProductGroup } from './restaurant-store-consolidation-write'

const suppliers = [
  { id: 'halal-food-service', name: 'Fournisseur', description: '', orderSource: 'portal' }
] as const
const scope = ['halal-food-service'] as const

function fixture(run: (storage: SupplierStorage, root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-local-product-review-'))
  try {
    const storage = new SupplierStorage(root, suppliers)
    const revision = storage.beginRun('halal-food-service', 'initial', 'manual')!
    storage.completeRun(
      'halal-food-service',
      'initial',
      revision,
      {
        prices: [],
        invoices: [],
        orders: [
          {
            id: 'purchase',
            reference: 'ORDER-1',
            orderedOn: '2026-12-01',
            status: null,
            totalCents: 100,
            currency: 'EUR',
            detailsStatus: 'available',
            source: 'portal',
            lines: [
              {
                name: 'Sel fin 1 kg',
                reference: 'SEL',
                quantity: 1,
                unitPriceCents: 100,
                totalCents: 100,
                taxBasis: 'HT'
              }
            ]
          }
        ]
      },
      '2026-12-01T10:00:00.000Z'
    )
    const { scanId } = storage.catalogueProducts.begin('halal-food-service')
    storage.catalogueProducts.commitPage('halal-food-service', scanId, {
      nextCursor: null,
      products: [
        { id: 'sel', name: 'Sel fin 1 kg', reference: 'SEL', packaging: '1 kg', amountCents: 100 }
      ]
    })
    storage.restaurantStore.listProducts()
    run(storage, root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function preparePair(storage: SupplierStorage) {
  storage.restaurantStore.createProduct({ name: 'Sauce tomate maison', unit: 'kg' })
  storage.restaurantStore.createProduct({ name: 'Sauce tomate basilic', unit: 'kg' })
  const review = storage.restaurantStore.productReview
  const delivery = review.delivery('products', scope)!
  expect(delivery.phase).toBe('local-duplicates')
  const peer = delivery.relatedArticleIds![0]!
  const context = {
    articleId: delivery.article.id,
    revision: delivery.revision,
    localRevision: delivery.localRevision
  }
  const conclusion: PegolottiStoreReviewConclusion = {
    articleId: delivery.article.id,
    revision: delivery.revision,
    phase: 'local-duplicates',
    localRevision: delivery.localRevision,
    outcome: 'reviewed',
    summary: 'Les recettes locales sont distinctes.',
    examinedSuppliers: [],
    results: [
      {
        articleId: peer,
        outcome: 'distinct',
        evidence: 'La recette au basilic diffère de la recette maison.'
      }
    ]
  }
  return { review, delivery, peer, context, conclusion }
}

it('decides local neighbours before catalogue expansion, with explicit comparative reads and durable pair receipts', () =>
  fixture((storage, root) => {
    const { review, delivery, peer, context, conclusion } = preparePair(storage)
    expect(review.acknowledge(delivery)).toBe(false)
    review.recordArticleRead('products', scope, delivery.article.id, context)
    expect(review.recordArticleRead('products', scope, peer)).toMatchObject({ superseded: true })
    expect(() => review.completeArticle('products', scope, conclusion)).toThrow(
      'Lis chaque article voisin'
    )
    expect(review.recordArticleRead('products', scope, peer, context)).toMatchObject({
      comparison: true,
      phase: 'local-duplicates'
    })
    expect(() =>
      review.completeArticle('products', scope, {
        ...conclusion,
        results: [
          {
            articleId: peer,
            outcome: 'merged',
            evidence: 'Ces deux articles représentent le même produit.'
          }
        ]
      })
    ).toThrow('articles canoniques')
    expect(review.completeArticle('products', scope, conclusion)).toMatchObject({ recorded: true })
    expect(review.hasResult(delivery)).toBe(true)
    expect(review.acknowledge(delivery)).toBe(true)
    const reopened = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(reopened.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 1,
      pending: 0,
      unresolved: 0
    })
    expect(reopened.delivery('products', scope)?.phase).toBeUndefined()
    expect(reopened.progress('products', scope)).toMatchObject({
      total: 3,
      completed: 2,
      pending: 1
    })
    const widened = ['halal-food-service', 'metro']
    expect(reopened.progress('products', widened, scope)?.local).toMatchObject({
      completed: 1,
      pending: 0
    })
    expect(reopened.delivery('products', widened, scope)?.phase).toBeUndefined()
  }))

it('rejects stale exclusions and technical publication failures while keeping genuine unresolved decisions once', () =>
  fixture((storage) => {
    const { review, delivery, peer, context, conclusion } = preparePair(storage)
    review.recordArticleRead('products', scope, delivery.article.id, context)
    review.recordArticleRead('products', scope, peer, context)
    storage.restaurantStore.renameProduct(peer, 'Sauce tomate basilic bio')
    expect(() => review.completeArticle('products', scope, conclusion)).toThrow(
      'faits de cette famille ont changé'
    )
    review.recordArticleRead('products', scope, peer, context)
    review.recordPublicationResult(
      'products',
      scope,
      peer,
      'Le catalogue a changé pendant la publication.'
    )
    expect(() => review.completeArticle('products', scope, conclusion)).toThrow(
      'rapprochement doit être repris'
    )
    review.recordPublicationResult('products', scope, delivery.article.id, null)
    expect(() => review.completeArticle('products', scope, conclusion)).toThrow(
      'rapprochement doit être repris'
    )
    review.recordPublicationResult('products', scope, peer, null)
    review.completeArticle('products', scope, {
      ...conclusion,
      outcome: 'needs-review',
      results: [
        {
          articleId: peer,
          outcome: 'unresolved',
          evidence: 'La composition complète est absente des documents disponibles.'
        }
      ]
    })
    expect(review.acknowledge(delivery)).toBe(true)
    expect(review.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 1,
      pending: 0,
      unresolved: 1,
      probableDuplicates: [
        {
          articles: expect.arrayContaining([{ id: peer, name: 'Sauce tomate basilic bio' }]),
          evidence: 'La composition complète est absente des documents disponibles.'
        }
      ]
    })
    expect(review.delivery('products', scope)?.phase).toBeUndefined()
  }))

it('revisits prior-method unresolved identities once while retaining distinct decisions and newer conclusions', () =>
  fixture((storage, root) => {
    const { review, delivery, peer, context, conclusion } = preparePair(storage)
    review.recordArticleRead('products', scope, delivery.article.id, context)
    review.recordArticleRead('products', scope, peer, context)
    review.completeArticle('products', scope, {
      ...conclusion,
      outcome: 'needs-review',
      results: [
        {
          articleId: peer,
          outcome: 'unresolved',
          evidence: 'La recette complète du produit maison reste à documenter.'
        }
      ]
    })
    expect(review.acknowledge(delivery)).toBe(true)
    storage.restaurantStore.createProduct({ name: 'Papier cuisson rouleau', unit: 'piece' })
    storage.restaurantStore.createProduct({ name: 'Papier cuisson feuille', unit: 'piece' })
    const distinct = review.delivery('products', scope)!
    const distinctPeer = distinct.relatedArticleIds![0]!
    const distinctContext = {
      articleId: distinct.article.id,
      revision: distinct.revision,
      localRevision: distinct.localRevision
    }
    review.recordArticleRead('products', scope, distinct.article.id, distinctContext)
    review.recordArticleRead('products', scope, distinctPeer, distinctContext)
    review.completeArticle('products', scope, {
      ...conclusion,
      ...distinctContext,
      results: [
        {
          articleId: distinctPeer,
          outcome: 'distinct',
          evidence: 'Le papier en rouleau et les feuilles restent des articles distincts.'
        }
      ]
    })
    expect(review.acknowledge(distinct)).toBe(true)
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.prepare(`UPDATE restaurantProductReviewArticles SET localReceipt = (
        SELECT json_group_array(json_set(value, '$.identityPolicy', 1)) FROM json_each(localReceipt)
      ) WHERE localReceipt IS NOT NULL`).run()
      const saved = db
        .prepare('SELECT localReceipt FROM restaurantProductReviewArticles WHERE productId = ?')
        .get(delivery.article.id)!
      const legacy = JSON.parse(String(saved.localReceipt))[0]
      expect(review.progress('products', scope)?.local).toEqual({
        total: 2,
        completed: 1,
        pending: 1,
        unresolved: 0
      })
      const retry = review.delivery('products', scope)!
      expect(retry.article.id).toBe(delivery.article.id)
      const retryContext = {
        articleId: retry.article.id,
        revision: retry.revision,
        localRevision: retry.localRevision
      }
      review.recordArticleRead('products', scope, retry.article.id, retryContext)
      review.recordArticleRead('products', scope, peer, retryContext)
      review.completeArticle('products', scope, {
        ...conclusion,
        ...retryContext,
        outcome: 'needs-review',
        results: [
          {
            articleId: peer,
            outcome: 'unresolved',
            evidence: 'La composition reste absente après examen avec la nouvelle méthode.'
          }
        ]
      })
      expect(review.acknowledge(retry)).toBe(true)
      db.prepare(`UPDATE restaurantProductReviewArticles SET localReceipt =
        json_insert(localReceipt, '$[#]', json(?)) WHERE productId = ?`).run(
        JSON.stringify({ ...legacy, recordedAt: '2020-01-01T00:00:00.000Z' }),
        delivery.article.id
      )
    } finally {
      db.close()
    }
    const reopened = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(reopened.progress('products', scope)?.local).toEqual({
      total: 2,
      completed: 2,
      pending: 0,
      unresolved: 1,
      probableDuplicates: [expect.objectContaining({ articles: expect.any(Array) })]
    })
    expect(reopened.delivery('products', scope)?.phase).toBeUndefined()
    expect(reopened.progress('products', scope)?.local?.pending).toBe(0)
  }))

it('does not credit a resumed legacy assignment with the new identity method', () =>
  fixture((storage, root) => {
    const { review, delivery, conclusion } = preparePair(storage)
    review.dispatched(delivery, {
      sessionId: 'native',
      clientMessageId: 'legacy-local-review',
      fingerprint: 'legacy-local-prompt'
    })
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.prepare(`UPDATE restaurantProductReviewArticles SET localAssignment =
        json_set(json_remove(localAssignment, '$.identityPolicy'), '$.revision', 'legacy-in-flight')
        WHERE productId = ?`).run(delivery.article.id)
    } finally {
      db.close()
    }
    const complete = (work: typeof delivery) => {
      const peer = work.relatedArticleIds![0]!
      const context = {
        articleId: work.article.id,
        revision: work.revision,
        localRevision: work.localRevision
      }
      review.recordArticleRead('products', scope, work.article.id, context)
      review.recordArticleRead('products', scope, peer, context)
      expect(
        review.completeArticle('products', scope, {
          ...conclusion,
          ...context,
          outcome: 'needs-review',
          results: [
            {
              articleId: peer,
              outcome: 'unresolved',
              evidence: 'La composition complète reste absente des documents examinés.'
            }
          ]
        })
      ).toMatchObject({ recorded: true })
      expect(review.acknowledge(work)).toBe(true)
    }
    const resumed = review.delivery('products', scope)!
    complete(resumed)
    expect(review.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 0,
      pending: 1,
      unresolved: 0
    })
    const retry = review.delivery('products', scope)!
    expect(retry.localRevision).not.toBe(resumed.localRevision)
    complete(retry)
    const reopened = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(reopened.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 1,
      pending: 0,
      unresolved: 1,
      probableDuplicates: [expect.objectContaining({ articles: expect.any(Array) })]
    })
    expect(reopened.delivery('products', scope)?.phase).toBeUndefined()
  }))

it('preserves active local work and correlates publication retries after its subject becomes an alias', () =>
  fixture((storage, root) => {
    const { review, delivery, peer, context, conclusion } = preparePair(storage)
    review.dispatched(delivery, {
      sessionId: 'native',
      clientMessageId: 'local-review',
      fingerprint: 'local-prompt'
    })
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      expect(mergeRestaurantStoreProductGroup(db, peer, [delivery.article.id], true)).toBe(true)
    } finally {
      db.close()
    }
    const reopened = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(reopened.delivery('products', scope)).toMatchObject({
      article: { id: delivery.article.id },
      localRevision: delivery.localRevision,
      receipt: { clientMessageId: 'local-review' }
    })
    reopened.recordArticleRead('products', scope, peer, context)
    reopened.recordPublicationResult(
      'products',
      scope,
      delivery.article.id,
      'La publication native a échoué.'
    )
    const merged: PegolottiStoreReviewConclusion = {
      ...conclusion,
      results: [
        {
          articleId: peer,
          outcome: 'merged',
          evidence: 'La fusion native est confirmée sur le même article canonique.'
        }
      ]
    }
    expect(() => reopened.completeArticle('products', scope, merged)).toThrow(
      'publication native a échoué'
    )
    reopened.recordPublicationResult('products', scope, peer, null)
    expect(reopened.completeArticle('products', scope, merged)).toMatchObject({ recorded: true })
    expect(reopened.hasResult(delivery)).toBe(true)
    expect(reopened.acknowledge(delivery)).toBe(true)
    expect(reopened.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 1,
      pending: 0,
      unresolved: 0
    })
    expect(reopened.delivery('products', scope)?.phase).toBeUndefined()
  }))

it('keeps catalogue expansion behind local retries instead of skipping delayed local decisions', () =>
  fixture((storage) => {
    const { review, delivery } = preparePair(storage)
    review.interrupted(delivery, 'Interruption technique avant la décision locale.')
    const next = review.delivery('products', scope)!
    expect(next.phase).toBe('local-duplicates')
    expect(next.article.name).toContain('Sauce tomate')
  }))

it('reopens local decisions for enriched current identity evidence but preserves them across price-only refreshes', () =>
  fixture((storage) => {
    const { review, delivery: initial, peer } = preparePair(storage)
    const refresh = (amountCents: number, description: string) => {
      const { scanId } = storage.catalogueProducts.begin('halal-food-service')
      storage.catalogueProducts.commitPage('halal-food-service', scanId, {
        nextCursor: null,
        products: [
          {
            id: 'sel',
            name: 'Sel fin 1 kg',
            reference: 'SEL',
            packaging: '1 kg',
            amountCents: 100
          },
          {
            id: 'sauce',
            name: 'Sauce tomate maison',
            packaging: '1 kg',
            amountCents,
            description,
            attributes: [{ name: 'Prix unitaire', value: `${amountCents}` }]
          }
        ]
      })
    }
    refresh(500, 'Tomates et sel.')
    storage.restaurantStore.linkOffer({
      productId: initial.article.id,
      supplierId: 'halal-food-service',
      supplierProductId: 'sauce',
      kind: 'alternative',
      quantityPerPack: 1
    })
    const delivery = review.delivery('products', scope)!
    const context = {
      articleId: delivery.article.id,
      revision: delivery.revision,
      localRevision: delivery.localRevision
    }
    review.recordArticleRead('products', scope, delivery.article.id, context)
    const neighbour = delivery.relatedArticleIds![0]!
    review.recordArticleRead('products', scope, neighbour, context)
    review.completeArticle('products', scope, {
      articleId: delivery.article.id,
      revision: delivery.revision,
      phase: 'local-duplicates',
      localRevision: delivery.localRevision,
      outcome: 'reviewed',
      examinedSuppliers: [],
      summary: 'Les recettes sont distinctes.',
      results: [
        {
          articleId: neighbour,
          outcome: 'distinct',
          evidence: 'La recette au basilic diffère de la recette maison.'
        }
      ]
    })
    expect(review.acknowledge(delivery)).toBe(true)
    refresh(650, 'Tomates et sel.')
    expect(review.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 1,
      pending: 0,
      unresolved: 0
    })
    refresh(650, 'Tomates, basilic et huile ; composition désormais documentée.')
    expect(review.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 0,
      pending: 1,
      unresolved: 0
    })
    expect(review.delivery('products', scope)).toMatchObject({
      phase: 'local-duplicates',
      relatedArticleIds: expect.arrayContaining([
        peer === delivery.article.id ? initial.article.id : peer
      ])
    })
  }))

it('preserves local receipts when a new link snapshot repeats current evidence already examined', () =>
  fixture((storage) => {
    const { review, delivery: initial } = preparePair(storage)
    const refresh = (description: string) => {
      const { scanId } = storage.catalogueProducts.begin('halal-food-service')
      storage.catalogueProducts.commitPage('halal-food-service', scanId, {
        nextCursor: null,
        products: [
          { id: 'sel', name: 'Sel fin 1 kg', reference: 'SEL', packaging: '1 kg' },
          { id: 'sauce', name: 'Sauce tomate maison', packaging: '1 kg', description }
        ]
      })
    }
    refresh('Tomates et sel.')
    const link = {
      productId: initial.article.id,
      supplierId: 'halal-food-service',
      supplierProductId: 'sauce',
      kind: 'alternative',
      quantityPerPack: 1
    } as const
    storage.restaurantStore.linkOffer(link)
    refresh('Tomates, huile et sel : composition complète documentée.')
    const delivery = review.delivery('products', scope)!
    const context = {
      articleId: delivery.article.id,
      revision: delivery.revision,
      localRevision: delivery.localRevision
    }
    const peer = delivery.relatedArticleIds![0]!
    review.recordArticleRead('products', scope, delivery.article.id, context)
    review.recordArticleRead('products', scope, peer, context)
    review.completeArticle('products', scope, {
      articleId: delivery.article.id,
      revision: delivery.revision,
      phase: 'local-duplicates',
      localRevision: delivery.localRevision,
      outcome: 'reviewed',
      examinedSuppliers: [],
      summary: 'Les recettes restent distinctes après lecture complète.',
      results: [
        {
          articleId: peer,
          outcome: 'distinct',
          evidence: 'La recette au basilic diffère de la recette maison publiée.'
        }
      ]
    })
    expect(review.acknowledge(delivery)).toBe(true)
    storage.restaurantStore.linkOffer({
      ...link,
      usageComment: 'Référence réattestée pour la cuisine.'
    })
    expect(review.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 1,
      pending: 0,
      unresolved: 0
    })
    refresh('Tomates, BASILIC et huile : nouvelle composition publiée.')
    expect(review.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 0,
      pending: 1,
      unresolved: 0
    })
  }))

it('keeps local identity decisions after automatic alternatives and derived packs until a pack becomes the default', () =>
  fixture((storage) => {
    const { review, delivery: initial } = preparePair(storage)
    const store = storage.restaurantStore
    store.setReplacementRules({ brand: 'any-brand', size: 'close-size' })
    store.createProduct({ name: 'Velouté champignon forestier', unit: 'kg' })
    const { scanId } = storage.catalogueProducts.begin('halal-food-service')
    storage.catalogueProducts.commitPage('halal-food-service', scanId, {
      nextCursor: null,
      products: [
        { id: 'sel', name: 'Sel fin 1 kg', reference: 'SEL', packaging: '1 kg' },
        {
          id: 'sauce',
          name: 'Sauce tomate maison 1 kg',
          brand: 'Cuisine Maison',
          packaging: '1 kg',
          description: 'Tomates et sel.'
        },
        {
          id: 'pack',
          name: 'Sauce tomate maison 2 kg',
          brand: 'Cuisine Maison',
          packaging: '2 kg',
          description: 'Tomates et sel.'
        },
        {
          id: 'alternative',
          name: 'Velouté champignon forestier',
          brand: 'Forêt',
          packaging: '1 kg',
          description: 'Champignons et crème.'
        }
      ]
    })
    store.linkOffer({
      productId: initial.article.id,
      supplierId: 'halal-food-service',
      supplierProductId: 'sauce',
      kind: 'exact',
      quantityPerPack: 1
    })
    const delivery = review.delivery('products', scope)!
    const peer = delivery.relatedArticleIds![0]!
    const context = {
      articleId: delivery.article.id,
      revision: delivery.revision,
      localRevision: delivery.localRevision
    }
    review.recordArticleRead('products', scope, delivery.article.id, context)
    review.recordArticleRead('products', scope, peer, context)
    review.completeArticle('products', scope, {
      articleId: delivery.article.id,
      revision: delivery.revision,
      phase: 'local-duplicates',
      localRevision: delivery.localRevision,
      outcome: 'needs-review',
      examinedSuppliers: [],
      summary: 'La recette du voisin reste à documenter.',
      results: [
        {
          articleId: peer,
          outcome: 'unresolved',
          evidence: 'La recette détaillée du voisin ne permet pas de confirmer son identité.'
        }
      ]
    })
    expect(review.acknowledge(delivery)).toBe(true)
    const reference = storage.catalogueProducts.product('halal-food-service', 'sauce')!
    const { revision } = store.productProposals.record({
      uid: 'catalogue-review',
      botId: 'products',
      productId: delivery.article.id,
      newItem: true,
      candidates: [
        {
          supplierId: 'halal-food-service',
          supplierProductId: 'pack',
          kind: 'autre_conditionnement',
          evidence: 'Même recette et marque publiées dans un conditionnement de 2 kg.'
        },
        {
          supplierId: 'halal-food-service',
          supplierProductId: 'alternative',
          kind: 'alternative',
          evidence: 'Autre recette et autre marque, proposée comme alternative.'
        }
      ]
    })
    expect(
      store.productProposals.applyReviewed('catalogue-review', revision, [
        {
          reference,
          offer: storage.catalogueProducts.product('halal-food-service', 'pack')!,
          relationship: 'autre_conditionnement',
          authorizedSuppliers: ['halal-food-service']
        },
        {
          reference,
          offer: storage.catalogueProducts.product('halal-food-service', 'alternative')!,
          relationship: 'alternative',
          authorizedSuppliers: ['halal-food-service']
        }
      ]).a_verifier
    ).toEqual([])
    const details = store.product(delivery.article.id)!
    expect(details.offers.map(({ supplierProductId }) => supplierProductId).sort()).toEqual([
      'alternative',
      'pack',
      'sauce'
    ])
    expect(review.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 1,
      pending: 0,
      unresolved: 1,
      probableDuplicates: [expect.objectContaining({ articles: expect.any(Array) })]
    })
    const pack = details.offers.find(({ supplierProductId }) => supplierProductId === 'pack')!
    store.setDefaultOffer(delivery.article.id, pack.id)
    expect(review.progress('products', scope)?.local).toEqual({
      total: 1,
      completed: 0,
      pending: 1,
      unresolved: 0
    })
  }))
