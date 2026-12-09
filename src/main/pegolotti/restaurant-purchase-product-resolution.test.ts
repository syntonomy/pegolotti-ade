import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SupplierStorage } from './supplier-storage'

const suppliers = [
  { id: 'halal-food-service', name: 'Fournisseur', description: '', orderSource: 'portal' }
] as const
const supplier = 'halal-food-service'

function prepare(root: string, catalogue = true) {
  const storage = new SupplierStorage(root, suppliers)
  const existing = storage.restaurantStore.createProduct({
    name: 'Sauce tomate maison',
    unit: 'kg'
  })
  if (catalogue) {
    const { scanId } = storage.catalogueProducts.begin(supplier)
    storage.catalogueProducts.commitPage(supplier, scanId, {
      nextCursor: null,
      products: [
        { id: 'sauce', reference: 'S-1', name: 'Sauce tomate basilic 1 kg', packaging: '1 kg' }
      ]
    })
  }
  const revision = storage.beginRun(supplier, 'import', 'manual')!
  storage.completeRun(
    supplier,
    'import',
    revision,
    {
      prices: [],
      invoices: [],
      orders: [
        {
          id: 'held-order',
          reference: 'HELD',
          orderedOn: '2026-12-10',
          status: null,
          totalCents: 500,
          currency: 'EUR',
          detailsStatus: 'available',
          source: 'portal',
          lines: [
            {
              name: 'Sauce tomate basilic 1 kg',
              reference: 'S-1',
              quantity: 2,
              unitPriceCents: 250,
              totalCents: 500,
              taxBasis: 'HT'
            }
          ]
        }
      ]
    },
    '2026-12-10T10:00:00.000Z'
  )
  storage.restaurantStore.reconcilePurchases()
  const readiness = storage.orderCatalogueCases.progress('products', [supplier])
  const [ref] = storage.orderCatalogueCases.captureChanges([supplier], 8).cases
  if (!ref) {
    throw new Error('Dossier d’import attendu.')
  }
  return { storage, existing, ref, readiness }
}

it.each([
  { catalogue: true, expectedOffers: ['sauce'] },
  { catalogue: false, expectedOffers: [] }
])(
  'holds an imported line until its agent chooses an existing article, including catalogue=$catalogue',
  ({ catalogue, expectedOffers }) => {
    const root = mkdtempSync(join(tmpdir(), 'pegolotti-import-existing-'))
    try {
      const { storage, existing, ref, readiness } = prepare(root, catalogue)
      expect(readiness).toMatchObject({ ordersToCheck: 1, ordersWaitingForCatalogue: 0 })
      const destination = {
        botId: 'products',
        workspaceId: 'workspace',
        sessionId: 'native-import'
      }
      const reserved = storage.orderCatalogueCases.reserveReviewDelivery(
        [supplier],
        destination,
        () => 'Choisir l’article de cette ligne.'
      )!
      expect(reserved.ref).toEqual(ref)
      storage.orderCatalogueCases.parkReview(reserved.operationId, 'turn-without-result')
      expect(storage.orderCatalogueCases.retryRefs([supplier], destination, null, 8)).toEqual([ref])
      expect(storage.restaurantStore.listProducts().map(({ name }) => name)).toEqual([
        'Sauce tomate maison'
      ])
      expect(storage.orderCatalogueCases.read(ref)).toMatchObject({
        articleId: null,
        storeCandidates: [{ productId: existing.id, name: 'Sauce tomate maison', unit: 'kg' }]
      })
      const wrong = storage.restaurantStore.createProduct({ name: 'Lait entier', unit: 'l' })
      expect(
        storage.orderCatalogueCases.recordResult(ref, 'products', {
          kind: 'store-product',
          target: { kind: 'existing', productId: wrong.id },
          evidence: 'Ce produit ne figure pas parmi les candidats de la ligne.'
        })
      ).toEqual({ status: 'case-unavailable' })
      const choice = {
        kind: 'store-product' as const,
        target: { kind: 'existing' as const, productId: existing.id },
        evidence:
          'La référence achetée correspond à la sauce utilisée pour cet article du restaurant.'
      }
      expect(storage.orderCatalogueCases.recordResult(ref, 'products', choice)).toMatchObject({
        status: 'recorded'
      })
      expect(
        storage.restaurantStore
          .product(existing.id)
          ?.offers.map(({ supplierProductId }) => supplierProductId)
      ).toEqual(expectedOffers)
      expect(
        storage.restaurantStore
          .listProducts()
          .map(({ name }) => name)
          .sort()
      ).toEqual(['Lait entier', 'Sauce tomate maison'])
      expect(storage.orderCatalogueCases.recordResult(ref, 'products', choice)).toMatchObject({
        status: 'replayed'
      })
      expect(
        storage.orderCatalogueCases.recordResult(ref, 'products', {
          ...choice,
          target: { kind: 'new', name: 'Autre sauce', unit: 'kg' }
        })
      ).toEqual({ status: 'result-conflict' })
      expect(
        storage.restaurantStore
          .listProducts()
          .map(({ name }) => name)
          .sort()
      ).toEqual(['Lait entier', 'Sauce tomate maison'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
)

it('creates a distinct article only after the agent rules out the existing import candidates', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-import-new-'))
  try {
    const { storage, existing, ref } = prepare(root)
    const result = storage.orderCatalogueCases.recordResult(ref, 'products', {
      kind: 'store-product',
      target: { kind: 'new', name: 'Sauce tomate basilic', unit: 'kg' },
      evidence:
        'La recette au basilic est distincte de la sauce maison existante et doit rester un article séparé.'
    })
    expect(result).toMatchObject({ status: 'recorded' })
    expect(
      storage.restaurantStore
        .listProducts()
        .map(({ name }) => name)
        .sort()
    ).toEqual(['Sauce tomate basilic', 'Sauce tomate maison'])
    expect(storage.restaurantStore.product(existing.id)?.offers).toEqual([])
    const added = storage.restaurantStore
      .listProducts()
      .find(({ name }) => name === 'Sauce tomate basilic')!
    expect(
      storage.restaurantStore
        .product(added.id)
        ?.offers.map(({ supplierProductId }) => supplierProductId)
    ).toEqual(['sauce'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('reserves an unresolved import attachment before older catalogue-only review cases', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-import-priority-'))
  try {
    const { storage } = prepare(root)
    const { scanId } = storage.catalogueProducts.begin(supplier)
    storage.catalogueProducts.commitPage(supplier, scanId, {
      nextCursor: null,
      products: [
        { id: 'sauce', reference: 'S-1', name: 'Sauce tomate basilic 1 kg', packaging: '1 kg' },
        {
          id: 'fresh',
          reference: 'L-2',
          name: 'Levure fraîche',
          variant: 'fraîche',
          packaging: '500 g'
        },
        { id: 'dry', reference: 'L-2', name: 'Levure sèche', variant: 'sèche', packaging: '500 g' }
      ]
    })
    const revision = storage.beginRun(supplier, 'older-case', 'manual')!
    storage.completeRun(
      supplier,
      'older-case',
      revision,
      {
        prices: [],
        invoices: [],
        orders: [
          {
            id: 'legacy-order-13',
            reference: 'OLD',
            orderedOn: '2026-12-01',
            status: null,
            totalCents: 250,
            currency: 'EUR',
            detailsStatus: 'available',
            source: 'portal',
            lines: [
              {
                name: 'Levure de boulanger 500 g',
                reference: 'L-2',
                quantity: 1,
                unitPriceCents: 250,
                totalCents: 250,
                taxBasis: 'HT'
              }
            ]
          }
        ]
      },
      '2026-12-10T11:00:00.000Z'
    )
    storage.restaurantStore.reconcilePurchases()
    storage.orderCatalogueCases.captureChanges([supplier], 8)
    expect(
      storage.orderCatalogueCases
        .listPendingRefs([supplier], 8)
        .refs.map((ref) => storage.orderCatalogueCases.read(ref)?.orderReference)
    ).toEqual(['OLD', 'HELD'])
    const reserved = storage.orderCatalogueCases.reserveReviewDelivery(
      [supplier],
      {
        botId: 'products',
        workspaceId: 'workspace',
        sessionId: 'native-import'
      },
      () => 'Examiner la ligne importée.'
    )!
    expect(storage.orderCatalogueCases.read(reserved.ref)?.orderReference).toBe('HELD')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('refreshes an import case after its store candidate changes and rejects the obsolete choice', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-import-refresh-'))
  try {
    const { storage, existing, ref } = prepare(root)
    storage.restaurantStore.renameProduct(existing.id, 'Sauce tomate spéciale')
    const choice = {
      kind: 'store-product' as const,
      target: { kind: 'existing' as const, productId: existing.id },
      evidence: 'La recette achetée correspond à cet article et son unité magasin.'
    }
    expect(storage.orderCatalogueCases.recordResult(ref, 'products', choice)).toEqual({
      status: 'case-unavailable'
    })
    expect(storage.orderCatalogueCases.readEvidence(ref)).toMatchObject({
      storeCandidates: [{ name: 'Sauce tomate maison' }]
    })
    const [updated] = storage.orderCatalogueCases.captureChanges([supplier], 8).cases
    expect(storage.orderCatalogueCases.read(updated!)).toMatchObject({
      articleId: null,
      storeCandidates: [{ productId: existing.id, name: 'Sauce tomate spéciale' }]
    })
    expect(storage.orderCatalogueCases.recordResult(updated!, 'products', choice)).toMatchObject({
      status: 'recorded'
    })
    expect(storage.restaurantStore.listProducts().map(({ name }) => name)).toEqual([
      'Sauce tomate spéciale'
    ])
    expect(
      storage.restaurantStore
        .product(existing.id)
        ?.offers.map(({ supplierProductId }) => supplierProductId)
    ).toEqual(['sauce'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
