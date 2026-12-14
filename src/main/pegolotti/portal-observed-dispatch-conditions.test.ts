import { expect, it } from 'vitest'
import { withCommercialEvidence } from './gpt-basket-commercial-application'
import { projectDispatch } from './gpt-basket-result'
import {
  dispatchOfferQuantityConditionsText,
  type DispatchOfferQuantityRule
} from './dispatch-offer-quantity-rules'
import {
  createGptDispatchRegistry,
  runGptDispatch,
  type GptDispatchData,
  type GptDispatchScenario
} from './gpt-dispatch/engine'
import {
  portalObservedDispatchCondition,
  withOwnerMinimumScope
} from './portal-observed-dispatch-conditions'
import type { SupplierPortalOrderTerms } from './supplier-adapter'

const supplierId = 'metro'
const offerId = 'tomatoes'
const sourceUrl = 'https://grossiste.example/content/livraison'

function plan(terms: SupplierPortalOrderTerms | null, rule?: DispatchOfferQuantityRule) {
  const scenario: GptDispatchScenario = {
    format: 'offers-v4',
    asOf: '2026-12-12',
    items: [
      {
        id: 'need',
        productKey: 'store:tomatoes',
        name: 'Tomates',
        demand: 3,
        unit: 'piece',
        deadline: 1,
        maxSurplus: 20
      }
    ],
    suppliers: [{ id: supplierId, name: 'Grossiste', agreementText: '' }],
    offers: [
      {
        id: offerId,
        supplierId,
        name: 'Boîte de tomates',
        productKey: 'store:tomatoes',
        packQuantity: 1,
        packUnit: 'piece',
        price: 40,
        priceBasis: 'pack',
        taxBasis: 'HT',
        vatRate: 5.5,
        priceKind: 'current',
        availability: 'available',
        stock: 50,
        availableDay: 0,
        deliveryDays: 0,
        validUntilDay: 1,
        ...(rule && { conditionsText: dispatchOfferQuantityConditionsText(rule) })
      }
    ],
    compatibilities: [{ needId: 'need', offerId, kind: 'exact', decision: 'accepted' }]
  }
  const data: GptDispatchData = {
    scenario,
    registry: createGptDispatchRegistry(scenario),
    catalog: {
      products: [{ id: 'tomatoes', unit: 'piece' }],
      needProducts: [{ needId: 'need', productId: 'tomatoes' }]
    },
    commercialWorkspace: { format: 'commercial-v7', buyer: null, offerFacts: [] }
  }
  const condition = portalObservedDispatchCondition(supplierId, terms, new Date(0).toISOString())
  const applied = withCommercialEvidence(
    data,
    scenario.asOf,
    new Map([[supplierId, condition]]),
    undefined,
    false,
    new Map(rule ? [[offerId, rule]] : [])
  )
  expect(applied.blockers).toEqual([])
  const snapshot = { data: applied.data, settings: applied.settings }
  const result = projectDispatch(
    snapshot,
    runGptDispatch(snapshot),
    new Map(),
    new Map(),
    'current',
    applied.conditionAgreements
  )
  if (!('suppliers' in result)) {
    throw new Error(`Aucun devis : ${JSON.stringify(result)}`)
  }
  return result
}

it('prices a supplier without declared terms from the minimum and delivery fee read on its portal', () => {
  const result = plan({
    requirements: [
      {
        id: 'minimum',
        kind: 'minimum-amount',
        minimumCents: 20_000,
        currency: 'EUR',
        taxBasis: 'HT',
        scope: { kind: 'cart' },
        sourceUrl
      }
    ],
    delivery: {
      sourceUrl,
      deliveryFee: { amountCents: 1500, taxBasis: 'HT' },
      freeDeliveryFrom: { amountCents: 30_000, taxBasis: 'HT' }
    }
  })

  expect(result.lines.map(({ packs }) => packs)).toEqual([5])
  expect(result.suppliers[0]).toMatchObject({
    subtotalCents: 20_000,
    deliveryCents: 1500,
    declaredConditions: { observedOnPortal: true }
  })
})

it('lets a supplier with no portal terms be priced instead of blocking the calculation', () => {
  const result = plan(null)

  expect(result.lines.map(({ packs }) => packs)).toEqual([3])
  expect(result.suppliers[0]).toMatchObject({ subtotalCents: 12_000, deliveryCents: 0 })
})

it('reaches a portal minimum counted in items', () => {
  const result = plan({
    requirements: [
      {
        id: 'articles',
        kind: 'minimum-quantity',
        minimum: 7,
        unit: 'articles',
        scope: { kind: 'cart' },
        sourceUrl
      }
    ]
  })

  expect(result.lines.map(({ packs }) => packs)).toEqual([7])
})

it('leaves a portal minimum counted in another unit to the portal cart', () => {
  const result = plan({
    requirements: [
      {
        id: 'kg',
        kind: 'minimum-quantity',
        minimum: 7,
        unit: 'kg',
        scope: { kind: 'cart' },
        sourceUrl
      }
    ]
  })

  expect(result.lines.map(({ packs }) => packs)).toEqual([3])
})

it('orders a product in its catalogue minimum and quantity step', () => {
  expect(plan(null, { minimum: 10, step: 5 }).lines.map(({ packs }) => packs)).toEqual([10])
  expect(plan(null, { minimum: 4, step: 4 }).lines.map(({ packs }) => packs)).toEqual([4])
})

it('applies a minimum read under one category to the whole order unless the owner limits it', () => {
  const terms: SupplierPortalOrderTerms = {
    requirements: [
      {
        id: 'articles',
        kind: 'minimum-quantity',
        minimum: 7,
        unit: 'articles',
        scope: { kind: 'category', category: 'Accueil' },
        sourceUrl
      }
    ]
  }

  expect(plan(withOwnerMinimumScope(terms, 'order')).lines.map(({ packs }) => packs)).toEqual([7])
  expect(plan(withOwnerMinimumScope(terms, 'category')).lines.map(({ packs }) => packs)).toEqual([
    3
  ])
})

it('quotes one minimum read both on the cart and under the root category as one clause', () => {
  const terms: SupplierPortalOrderTerms = {
    requirements: [
      {
        id: 'cart',
        kind: 'minimum-quantity',
        minimum: 7,
        unit: 'articles',
        scope: { kind: 'cart' },
        sourceUrl
      },
      {
        id: 'root',
        kind: 'minimum-quantity',
        minimum: 7,
        unit: 'produits',
        scope: { kind: 'category', category: 'Rayon général' },
        sourceUrl: 'https://grossiste.example/panier'
      }
    ]
  }

  for (const scope of ['order', 'category'] as const) {
    const condition = portalObservedDispatchCondition(
      supplierId,
      withOwnerMinimumScope(terms, scope),
      '2026-12-12T00:00:00.000Z'
    )
    expect(condition.text.split('\n').slice(1)).toEqual([
      'Minimum de commande : 7 articles par commande. Sources : https://grossiste.example/content/livraison ; https://grossiste.example/panier.'
    ])
    expect(condition.summary).toBe('Minimum 7 articles')
  }
})
