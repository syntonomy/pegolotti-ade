import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SupplierStorage } from './supplier-storage'
import { readProductReviewSupplierScope } from './restaurant-product-review-supplier-scope'

const historical = {
  id: 'metro',
  name: 'Grossiste archivé',
  description: '',
  orderSource: 'portal'
} as const
const current = {
  id: 'bullays',
  name: 'Grossiste actif',
  description: '',
  orderSource: 'portal'
} as const

it.each(['none', 'running'] as const)(
  'reviews every stored local identity with %s active catalogue, retaining historical receipts and access guards',
  async (catalogue) => {
    const root = mkdtempSync(join(tmpdir(), 'pegolotti-historical-local-'))
    try {
      const initial = new SupplierStorage(root, [historical])
      const { scanId } = initial.catalogueProducts.begin('metro')
      initial.catalogueProducts.commitPage('metro', scanId, {
        nextCursor: null,
        products: [
          { id: 'sauce-a', reference: 'SA', name: 'Sauce tomate basilic', amountCents: 200 },
          { id: 'sauce-b', reference: 'SB', name: 'Sauce tomate maison', amountCents: 300 }
        ]
      })
      for (const [name, supplierProductId] of [
        ['Sauce tomate basilic', 'sauce-a'],
        ['Sauce tomate maison', 'sauce-b']
      ]) {
        const article = initial.restaurantStore.createProduct({ name: name!, unit: 'piece' })
        initial.restaurantStore.linkOffer({
          productId: article.id,
          supplierId: 'metro',
          supplierProductId: supplierProductId!,
          kind: 'exact',
          quantityPerPack: 1
        })
      }
      const revision = initial.beginRun('metro', 'history', 'manual')!
      initial.completeRun(
        'metro',
        'history',
        revision,
        {
          prices: [],
          invoices: [],
          orders: [
            {
              id: 'old-order',
              reference: 'OLD-1',
              orderedOn: '2026-01-02',
              status: null,
              totalCents: 500,
              currency: 'EUR',
              detailsStatus: 'available',
              source: 'portal',
              lines: [
                {
                  reference: 'SA',
                  name: 'Sauce tomate basilic',
                  quantity: 1,
                  unitPriceCents: 200,
                  totalCents: 200,
                  taxBasis: 'HT'
                },
                {
                  reference: 'SB',
                  name: 'Sauce tomate maison',
                  quantity: 1,
                  unitPriceCents: 300,
                  totalCents: 300,
                  taxBasis: 'HT'
                }
              ]
            }
          ]
        },
        '2026-01-02T10:00:00.000Z'
      )
      initial.restaurantStore.listProducts()
      initial.restaurantStore.createProduct({ name: 'Farine de blé', unit: 'kg' })
      const storage = new SupplierStorage(root, catalogue === 'running' ? [current] : [])
      if (catalogue === 'running') {
        storage.catalogueProducts.begin('bullays')
      }
      const active = catalogue === 'running' ? (['bullays'] as const) : []
      const scope = await readProductReviewSupplierScope(
        {
          liveSupplierIds: () => active,
          restaurantStore: storage.restaurantStore
        },
        () => true
      )
      expect(scope.localSuppliers).toEqual(['metro'])
      expect(scope.catalogueSuppliers).toEqual(
        catalogue === 'running' ? ['bullays', 'metro'] : ['metro']
      )
      const review = storage.restaurantStore.productReview
      expect(
        storage.restaurantStore
          .listProducts()
          .map(({ name }) => name)
          .sort()
      ).toEqual(['Farine de blé', 'Sauce tomate basilic', 'Sauce tomate maison'])
      const delivery = review.delivery('products', scope.localSuppliers, scope.catalogueSuppliers)!
      expect(delivery.phase).toBe('local-duplicates')
      const peer = delivery.relatedArticleIds![0]!
      expect(
        [
          storage.restaurantStore.product(delivery.article.id)!.product.name,
          storage.restaurantStore.product(peer)!.product.name
        ].sort()
      ).toEqual(['Sauce tomate basilic', 'Sauce tomate maison'])
      const context = {
        articleId: delivery.article.id,
        revision: delivery.revision,
        localRevision: delivery.localRevision
      }
      review.recordArticleRead(
        'products',
        scope.localSuppliers,
        delivery.article.id,
        context,
        scope.catalogueSuppliers
      )
      review.recordArticleRead(
        'products',
        scope.localSuppliers,
        peer,
        context,
        scope.catalogueSuppliers
      )
      const conclusion = {
        ...context,
        phase: 'local-duplicates' as const,
        outcome: 'reviewed' as const,
        summary: 'Deux recettes de sauces distinctes.',
        examinedSuppliers: [],
        results: [
          {
            articleId: peer,
            outcome: 'distinct' as const,
            evidence:
              'La recette au basilic diffère de la recette maison conservée dans les achats.'
          }
        ]
      }
      const revoked = await readProductReviewSupplierScope(
        { liveSupplierIds: () => active, restaurantStore: storage.restaurantStore },
        (id) => id !== 'metro'
      )
      expect(
        review.completeArticle(
          'products',
          revoked.localSuppliers,
          conclusion,
          revoked.catalogueSuppliers
        )
      ).toMatchObject({ recorded: false, superseded: true })
      expect(
        review.completeArticle(
          'products',
          scope.localSuppliers,
          conclusion,
          scope.catalogueSuppliers
        )
      ).toMatchObject({ recorded: true })
      expect(review.acknowledge(delivery)).toBe(true)
      expect(
        review.progress('products', scope.localSuppliers, scope.catalogueSuppliers)
      ).toMatchObject({
        total: 3,
        completed: 1,
        pending: 2,
        outcomes: { settled: 0, noMatch: 0, waitingForYou: 0, notCompared: 1 },
        local: { total: 1, completed: 1, pending: 0, unresolved: 0 }
      })
      expect(
        Boolean(review.delivery('products', scope.localSuppliers, scope.catalogueSuppliers))
      ).toBe(catalogue === 'none')
      const reopened = new SupplierStorage(root, []).restaurantStore
      expect(reopened.productReview.progress('products', ['metro'], [])?.local).toEqual({
        total: 1,
        completed: 1,
        pending: 0,
        unresolved: 0
      })
      const purchases = reopened.purchaseStatistics('all')
      expect(purchases).toMatchObject({ purchases: 1, matchedLines: 2 })
      expect(
        purchases.products
          .map(({ product, amountHtCents }) => [product.name, amountHtCents])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      ).toEqual([
        ['Sauce tomate basilic', 200],
        ['Sauce tomate maison', 300]
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
)
