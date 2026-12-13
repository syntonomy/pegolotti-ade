import { createHash, randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketLine, PegolottiBasketResult } from '../../shared/pegolotti-basket'
import type { PegolottiTreasurySettings } from '../../shared/pegolotti-commercial-modules'
import type {
  PegolottiCartChange,
  PegolottiCatalogueProduct,
  PegolottiSupplierCart
} from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreProductDetails } from '../../shared/pegolotti-restaurant-store'
import { applyPegolottiGptBasketCarts } from './gpt-basket-carts'
import {
  planPegolottiBasketFromCurrentEvidence,
  type DispatchCommercialResolver
} from './gpt-basket-current'
import { projectGptBasketModuleControls } from './gpt-basket-module-controls'
import { basketReferenceKey } from './gpt-basket-reference-evidence'
import { prepareGptCommercialProgram } from './gpt-dispatch/engine'
import type { GptDispatchSettings } from './gpt-dispatch/snapshot'
import { allDispatchLinesAvailable } from './gpt-dispatch-offers'
import type { SupplierDispatchOffer } from './supplier-adapter'
import {
  assertPegolottiCartQuantity,
  type PegolottiCartExpectation
} from './supplier-cart-expectation'

const day = '2026-11-20'
const now = new Date(`${day}T10:00:00Z`)
const first = 'bullays'
const second = 'halal-food-service'

function fixture(selected: PegolottiLiveSupplierId[] = [first, second]) {
  const plans = new Map<
    string,
    {
      supplierId: PegolottiLiveSupplierId
      change: PegolottiCartChange
      expected?: PegolottiCartExpectation
    }
  >()
  const carts = new Map<PegolottiLiveSupplierId, PegolottiSupplierCart['lines']>()
  const unavailable = new Set<PegolottiLiveSupplierId>()
  const failResponse = new Set<PegolottiLiveSupplierId>()
  const reference = (supplierId: string) => `offer-${supplierId}`
  const catalogue = new Map<string, PegolottiCatalogueProduct>()
  const articles = new Map<string, PegolottiStoreProductDetails>()
  const lines: PegolottiBasketLine[] = []
  for (const supplierId of selected) {
    const productId = `store-${supplierId}`
    const supplierProductId = reference(supplierId)
    const offer: PegolottiCatalogueProduct = {
      supplierId,
      id: supplierProductId,
      name: 'Colis',
      reference: supplierProductId,
      amountCents: 250,
      taxBasis: 'HT',
      observedAt: now.toISOString(),
      availability: 'available'
    }
    catalogue.set(supplierProductId, offer)
    articles.set(productId, {
      product: { id: productId, name: 'Colis', unit: 'kg', createdAt: now.toISOString() },
      offers: [
        {
          id: `approved-${supplierId}`,
          supplierId,
          supplierProductId,
          kind: 'exact',
          quantityPerPack: 2.5,
          linkedAt: now.toISOString(),
          endedAt: null,
          provenance: 'manual',
          packagingChanged: false,
          offer,
          offerWhenLinked: offer
        }
      ],
      history: []
    })
    lines.push({
      productId,
      productName: 'Colis',
      supplierId,
      supplierProductId,
      offerName: 'Colis',
      packs: 2,
      quantity: 5,
      unit: 'kg',
      subtotalCents: 500
    })
    carts.set(supplierId, [])
  }
  const result: PegolottiBasketResult = {
    status: 'best-found',
    lines,
    suppliers: [],
    payableCents: 1000,
    deferredCreditCents: 0,
    engine: { version: 'lab-v25', asOf: day, searchComplete: true, source: 'current', blockers: [] }
  }
  return {
    result,
    carts,
    unavailable,
    failResponse,
    reference,
    dependencies: {
      store: { product: (id: string) => articles.get(id) ?? null },
      commerce: {
        product: (_id: PegolottiLiveSupplierId, productId: string) =>
          catalogue.get(productId) ?? null,
        readCart: async (supplierId: PegolottiLiveSupplierId) => {
          if (unavailable.has(supplierId)) {
            throw new Error('Panier indisponible')
          }
          return { supplierId, lines: structuredClone(carts.get(supplierId)!) }
        },
        prepareCartChange: async (
          supplierId: PegolottiLiveSupplierId,
          change: PegolottiCartChange,
          expected?: PegolottiCartExpectation
        ) => {
          const intentId = randomUUID()
          plans.set(intentId, { supplierId, change, expected })
          return { intentId, label: 'Préparation' }
        },
        confirmCartChange: async (intentId: string) => {
          const { supplierId, change, expected } = plans.get(intentId)!
          const lines = carts.get(supplierId)!
          assertPegolottiCartQuantity({ supplierId, lines }, expected)
          if (change.kind === 'add') {
            const previous = lines.find(({ productId }) => productId === change.productId)
            if (previous) {
              previous.quantity += change.quantity
            } else {
              lines.push({
                id: `line-${supplierId}`,
                productId: change.productId,
                name: 'Colis',
                quantity: change.quantity
              })
            }
          } else if (change.kind === 'set-quantity') {
            lines.find(({ id }) => id === change.lineId)!.quantity = change.quantity
          }
          if (failResponse.delete(supplierId)) {
            throw new Error('Connexion interrompue après écriture')
          }
          return { supplierId, lines: structuredClone(lines) }
        }
      }
    }
  }
}

it('requires the approved store link used in the preparation before changing a cart', async () => {
  const test = fixture([first])
  const line = 'lines' in test.result ? test.result.lines[0] : undefined
  if (!line) {
    throw new Error('Missing basket line')
  }
  line.storeOfferLinkId = 'withdrawn-link'
  await expect(
    applyPegolottiGptBasketCarts(test.result, test.dependencies, now)
  ).resolves.toMatchObject({ status: 'blocked', confirmed: [] })
  expect(test.carts.get(first)).toEqual([])
})

it('fills a TTC line only with the exact current portal price, tax and variant', async () => {
  const test = fixture([second])
  const line = 'lines' in test.result ? test.result.lines[0] : undefined
  const product = test.dependencies.commerce.product(second, test.reference(second))
  if (!line || !product) {
    throw new Error('Missing TTC fixture')
  }
  Object.assign(product, {
    amountCents: 610,
    taxBasis: 'TTC',
    sourceUrl: 'https://example.test/offer'
  })
  line.subtotalCents = 1156
  const current: SupplierDispatchOffer = {
    product: { ...product },
    vatRate: 5.5,
    stockPacks: 3,
    availableOn: day,
    deliveryOn: null,
    validThrough: null
  }
  const quoted = { ...current, product: { ...current.product } }
  expect(allDispatchLinesAvailable([line], [current], [quoted])).toBe(true)
  expect(allDispatchLinesAvailable([line], [{ ...current, vatRate: 5.5001 }], [quoted])).toBe(false)
  expect(
    allDispatchLinesAvailable(
      [line],
      [{ ...current, product: { ...current.product, sourceUrl: 'https://example.test/other' } }],
      [quoted]
    )
  ).toBe(false)
  expect(allDispatchLinesAvailable([{ ...line, subtotalCents: 1157 }], [current], [quoted])).toBe(
    false
  )
  await expect(
    applyPegolottiGptBasketCarts(test.result, test.dependencies, now)
  ).resolves.toMatchObject({ status: 'blocked', confirmed: [] })
  await expect(
    applyPegolottiGptBasketCarts(
      test.result,
      {
        ...test.dependencies,
        confirmedOffers: [{ ...current, product: { ...current.product, variant: 'Autre' } }]
      },
      now
    )
  ).resolves.toMatchObject({ status: 'blocked', confirmed: [] })
  expect(test.carts.get(second)).toEqual([])
  await expect(
    applyPegolottiGptBasketCarts(
      test.result,
      { ...test.dependencies, confirmedOffers: [current] },
      now
    )
  ).resolves.toMatchObject({ status: 'completed', confirmed: [{ supplierId: second, packs: 2 }] })
})

it('reconciles both supplier carts after a lost response and retries without duplicate quantities', async () => {
  const test = fixture()
  const otherLine = { id: 'unrelated', productId: 'offer-other', name: 'Autre achat', quantity: 7 }
  test.carts.set(first, [
    otherLine,
    { id: 'existing', productId: test.reference(first), name: 'Colis', quantity: 1 }
  ])
  test.failResponse.add(second)
  const firstRun = await applyPegolottiGptBasketCarts(test.result, test.dependencies, now)
  const repeated = await applyPegolottiGptBasketCarts(test.result, test.dependencies, now)
  expect(firstRun).toMatchObject({
    status: 'completed',
    confirmed: [
      { supplierId: first, packs: 2 },
      { supplierId: second, packs: 2 }
    ]
  })
  expect(repeated).toEqual(firstRun)
  expect(test.carts.get(first)?.map(({ id, quantity }) => [id, quantity])).toEqual([
    ['unrelated', 7],
    ['existing', 2]
  ])
  expect(test.carts.get(second)?.map(({ quantity }) => quantity)).toEqual([2])
})

it('fills portal carts in a mixed preparation without dispatching the direct-order supplier', async () => {
  const { result, dependencies, carts, unavailable } = fixture()
  unavailable.add(second)
  await expect(
    applyPegolottiGptBasketCarts(
      { ...result, cartUnavailableSuppliers: [second] },
      dependencies,
      now
    )
  ).resolves.toMatchObject({
    status: 'completed',
    confirmed: [{ supplierId: 'bullays', supplierProductId: 'offer-bullays', packs: 2 }]
  })
  expect(carts.get('halal-food-service')).toEqual([])
})

it('pauses the dispatch when the portal changes a pre-existing unrelated line', async () => {
  const test = fixture([first, second, 'metro'])
  const retained = {
    id: 'retained',
    productId: 'retained-offer',
    name: 'Autre achat',
    variant: 'Fine',
    quantity: 7
  }
  const approved: Pick<PegolottiSupplierCart, 'supplierId' | 'lines'> = {
    supplierId: first,
    lines: [retained]
  }
  test.carts.set(first, [{ ...retained, quantity: 6 }])
  const dependencies = {
    ...test.dependencies,
    reviewedCart: (supplierId: PegolottiLiveSupplierId) =>
      supplierId === first ? approved : { supplierId, lines: [] }
  }
  await expect(applyPegolottiGptBasketCarts(test.result, dependencies, now)).resolves.toMatchObject(
    {
      status: 'blocked',
      supplierId: first,
      confirmed: [],
      issue: expect.stringContaining('Une ligne déjà présente a changé')
    }
  )
  expect(test.carts.get(first)).toEqual([{ ...retained, quantity: 6 }])

  test.carts.set(first, [{ ...retained }])
  const { commerce } = dependencies
  await expect(
    applyPegolottiGptBasketCarts(
      test.result,
      {
        ...dependencies,
        commerce: {
          ...commerce,
          confirmCartChange: async (intentId) => {
            const reply = await commerce.confirmCartChange(intentId)
            const current = test.carts.get(first)!.find(({ id }) => id === retained.id)!
            current.variant = 'Épaisse'
            return reply
          }
        }
      },
      now
    )
  ).resolves.toMatchObject({
    status: 'partial',
    supplierId: first,
    confirmed: [{ supplierId: first, supplierProductId: test.reference(first), packs: 2 }],
    issue: expect.stringContaining('Une ligne déjà présente a changé')
  })
  expect(test.carts.get(first)?.[0]).toEqual({ ...retained, variant: 'Épaisse' })
  expect(test.carts.get(second)).toEqual([])
  expect(test.carts.get('metro')).toEqual([])
})

it('prepares METRO with the cart context and mode from the verified quote', async () => {
  const test = fixture(['metro'])
  const product = test.dependencies.commerce.product('metro', test.reference('metro'))
  if (!product) {
    throw new Error('Missing METRO quote fixture')
  }
  const cartContext = { accountProof: 'verified-pickup-cart', fulfillment: 'CLICK_AND_COLLECT' }
  const dependencies = {
    ...test.dependencies,
    confirmedOffers: [
      {
        product,
        vatRate: 5.5,
        stockPacks: 3,
        availableOn: day,
        deliveryOn: day,
        validThrough: day,
        cartContext
      }
    ],
    commerce: {
      ...test.dependencies.commerce,
      prepareCartChange: async (
        ...args: Parameters<typeof test.dependencies.commerce.prepareCartChange>
      ) => {
        const expected = args[2]
        if (
          expected?.accountProof !== 'verified-pickup-cart' ||
          expected.fulfillment !== 'CLICK_AND_COLLECT'
        ) {
          throw new Error('The cart no longer matches the METRO quote')
        }
        return test.dependencies.commerce.prepareCartChange(...args)
      }
    }
  }
  await expect(applyPegolottiGptBasketCarts(test.result, dependencies, now)).resolves.toMatchObject(
    {
      status: 'completed',
      confirmed: [{ supplierId: 'metro', packs: 2 }]
    }
  )
})

it('keeps the first cart untouched when the other supplier or its desired quantity cannot be confirmed', async () => {
  const test = fixture([first, 'metro'])
  test.unavailable.add('metro')
  await expect(
    applyPegolottiGptBasketCarts(test.result, test.dependencies, now)
  ).resolves.toMatchObject({ status: 'blocked', supplierId: 'metro', confirmed: [] })
  expect(test.carts.get(first)).toEqual([])
  test.unavailable.clear()
  test.carts.set('metro', [
    { id: 'large', productId: test.reference('metro'), name: 'Colis', quantity: 3 }
  ])
  await expect(
    applyPegolottiGptBasketCarts(test.result, test.dependencies, now)
  ).resolves.toMatchObject({ status: 'blocked', supplierId: 'metro', confirmed: [] })
  expect(test.carts.get(first)).toEqual([])
  expect(test.carts.get('metro')?.[0]?.quantity).toBe(3)
})

it('does not treat a different variant with the same reference as an existing dispatch line', async () => {
  const test = fixture()
  const productId = test.reference(second)
  test.dependencies.commerce.product(second, productId)!.variant = 'Fin'
  test.carts.set(second, [
    { id: 'variant', productId, name: 'Colis', quantity: 1, variant: 'Épais' }
  ])
  await expect(
    applyPegolottiGptBasketCarts(test.result, test.dependencies, now)
  ).resolves.toMatchObject({
    status: 'blocked',
    supplierId: second,
    confirmed: [],
    issue: expect.stringContaining('La variante présente')
  })
  expect(test.carts.get(first)).toEqual([])
  expect(test.carts.get(second)?.[0]?.quantity).toBe(1)
})

it('fills three carts from approved store references that have never appeared in a preparation', async () => {
  const test = fixture([first, second, 'metro'])
  const rows = test.result.lines
  const agreementText = 'Paiement à réception. Pas de frais de port, de remise ni de RFA.'
  const stock: NonNullable<GptDispatchSettings['stock']> = {
    enabled: true,
    zones: [
      {
        id: 'room',
        name: 'Réserve',
        capacity: 17,
        occupied: 2,
        unit: 'kg',
        storageRegime: 'ambient'
      }
    ],
    offerFootprints: rows.map(({ supplierId, supplierProductId, productId }) => ({
      offerId: `offer:${createHash('sha256').update(basketReferenceKey(supplierId, supplierProductId)).digest('hex')}`,
      productId,
      zoneId: 'room',
      perPack: 2.5,
      storageRegime: 'ambient'
    })),
    productStorage: rows.map(({ productId }) => ({
      productId,
      allowedZoneIds: ['room'],
      allowedRegimes: ['ambient']
    }))
  }
  const treasury = { availableAmount: 18.005, reserveAmount: 1, taxBasis: 'TTC' as const }
  let controls: {
    stock: typeof stock
    treasury: PegolottiTreasurySettings
  } = { stock, treasury }
  const budget = () => ({
    status: 'recorded' as const,
    budget: {
      origin: 'declared' as const,
      currency: 'EUR' as const,
      revision: 7,
      updatedAt: '2026-11-20T09:00:00Z',
      settings: controls.treasury
    }
  })
  const commercial: DispatchCommercialResolver = (data) => {
    const suppliers = data.scenario.suppliers.map((supplier) => ({ ...supplier, agreementText }))
    const prepared = {
      ...data,
      scenario: { ...data.scenario, suppliers },
      commercialWorkspace: {
        format: 'commercial-v7' as const,
        buyer: { paymentDays: 0, horizonDays: 90 },
        offerFacts: []
      },
      invoiceContext: {
        reports: suppliers.map(({ id }) => ({
          supplier: id,
          status: 'COMPLETE' as const,
          totals: { eligibleTurnoverHt: 0 },
          rebate: { mode: 'none' as const, tiers: [] }
        }))
      }
    }
    const commercialPrograms = suppliers.map(({ id: supplierId }) => {
      const checked = prepareGptCommercialProgram(prepared, supplierId, {
        supplier: supplierId,
        status: 'supported',
        rules: [],
        generalCitationIds: ['AGREEMENT_001'],
        unsupported: [],
        ambiguities: [],
        rebate: {
          basis: 'net',
          selector: { allTags: [], anyTags: [], excludeTags: [], offerIds: [] },
          timing: { anchor: 'order', days: 0, certain: true },
          citationIds: ['AGREEMENT_001']
        }
      })
      if (!checked.supported || !checked.program || !checked.sourceKey) {
        throw new Error(JSON.stringify(checked.violations))
      }
      return { supplierId, sourceKey: checked.sourceKey, program: checked.program }
    })
    return {
      data: { ...prepared, registry: { ...prepared.registry, commercialPrograms } },
      ...projectGptBasketModuleControls(data, controls)
    }
  }
  const input = {
    needs: rows.map(({ productId }) => ({ productId, quantity: 5, maximumQuantity: 5 })),
    terms: []
  }
  const offers = rows.map(({ supplierId, supplierProductId }) => ({
    product: test.dependencies.commerce.product(supplierId, supplierProductId)!,
    vatRate: 10,
    stockPacks: 2,
    availableOn: day,
    deliveryOn: '2026-11-23',
    validThrough: '2026-11-25'
  }))
  const result = await planPegolottiBasketFromCurrentEvidence(
    input,
    test.dependencies.store,
    { commercial, offers, treasury: budget() },
    now
  )
  expect(result).toMatchObject({
    status: 'best-found',
    directCashTtcCents: 1650,
    treasuryProjection: {
      status: 'checked',
      budget: {
        revision: 7,
        origin: 'declared',
        settings: { availableAmount: 18.005, reserveAmount: 1, taxBasis: 'TTC' }
      },
      directCashTtcEur: 16.5,
      remainingTtcEur: 1.505,
      cashFlowsHt: expect.arrayContaining([
        {
          supplierId: first,
          kind: 'payment',
          date: '2026-11-23',
          amountEur: -5,
          certain: true,
          includedInEconomic: true
        }
      ])
    },
    stockUses: [{ zone: 'Réserve', zoneId: 'room', quantity: 15, unit: 'kg' }],
    engine: {
      stockTargets: expect.arrayContaining([
        expect.objectContaining({ kind: 'package', supplierId: 'metro', zoneId: 'room' })
      ])
    },
    lines: [
      { supplierId: first, packs: 2, storeOfferLinkId: 'approved-bullays' },
      { supplierId: second, packs: 2, storeOfferLinkId: 'approved-halal-food-service' },
      { supplierId: 'metro', packs: 2, storeOfferLinkId: 'approved-metro' }
    ]
  })
  const calculate = () =>
    planPegolottiBasketFromCurrentEvidence(
      input,
      test.dependencies.store,
      { commercial, offers, treasury: budget() },
      now
    )
  controls = {
    stock: { ...stock, zones: [{ ...stock.zones![0]!, capacity: 16 }] },
    treasury
  }
  expect(await calculate()).toMatchObject({
    status: 'infeasible',
    engine: { stockTargets: [{ kind: 'zone', zoneId: 'room', name: 'Réserve' }] }
  })
  controls = { stock, treasury: { ...treasury, reserveAmount: 2 } }
  expect(await calculate()).toMatchObject({ status: 'infeasible' })
  controls = { stock, treasury: { ...treasury, availableAmount: 17.499 } }
  expect(await calculate()).toMatchObject({
    status: 'infeasible',
    treasuryProjection: {
      status: 'not-calculated',
      budget: { settings: { availableAmount: 17.499 } }
    }
  })
  controls = { stock, treasury: { ...treasury, availableAmount: 0 } }
  expect(await calculate()).toMatchObject({
    status: 'infeasible',
    treasuryProjection: { status: 'not-calculated', budget: { settings: { availableAmount: 0 } } }
  })
  controls = { stock, treasury: { ...treasury, availableAmount: null } }
  expect(await calculate()).toMatchObject({
    status: 'incomplete',
    treasuryProjection: {
      status: 'available-unknown',
      budget: { settings: { availableAmount: null } }
    }
  })
  controls = {
    stock: { ...stock, offerFootprints: stock.offerFootprints?.slice(1) },
    treasury
  }
  expect(await calculate()).toMatchObject({ status: 'incomplete' })
  controls = { stock, treasury }
  const currentPriceResult = await planPegolottiBasketFromCurrentEvidence(
    input,
    test.dependencies.store,
    {
      commercial,
      offers: offers.map((offer) =>
        offer.product.supplierId === 'metro'
          ? offer
          : { ...offer, deliveryOn: null, validThrough: null }
      ),
      treasury: budget(),
      allowCurrentPriceOnly: true
    },
    now
  )
  expect(currentPriceResult).toMatchObject({
    lines: [
      { supplierId: first, packs: 2, currentPriceOnly: true },
      { supplierId: second, packs: 2, currentPriceOnly: true },
      { supplierId: 'metro', packs: 2 }
    ],
    treasuryProjection: {
      status: 'checked',
      directCashTtcEur: 16.5,
      cashFlowsHt: expect.arrayContaining([
        {
          supplierId: first,
          kind: 'payment',
          date: null,
          amountEur: -5,
          certain: false,
          includedInEconomic: true
        },
        {
          supplierId: 'metro',
          kind: 'payment',
          date: '2026-11-23',
          amountEur: -5,
          certain: true,
          includedInEconomic: true
        }
      ])
    }
  })
  await expect(applyPegolottiGptBasketCarts(result, test.dependencies, now)).resolves.toMatchObject(
    {
      status: 'completed',
      confirmed: [
        { supplierId: first, packs: 2 },
        { supplierId: second, packs: 2 },
        { supplierId: 'metro', packs: 2 }
      ]
    }
  )
  expect(test.carts.get(first)?.[0]?.quantity).toBe(2)
  expect(test.carts.get(second)?.[0]?.quantity).toBe(2)
  const firstNeed = input.needs[0]!
  const incompleteAlternative = test.dependencies.store.product(input.needs[1]!.productId)!
    .offers[0]!
  const withAnotherReference = {
    product(id: string) {
      const record = test.dependencies.store.product(id)
      return record?.product.id === firstNeed.productId
        ? { ...record, offers: [...record.offers, incompleteAlternative] }
        : record
    }
  }
  expect(
    await planPegolottiBasketFromCurrentEvidence(
      { ...input, needs: [firstNeed] },
      withAnotherReference,
      { commercial, offers: [offers[0]!], treasury: budget() },
      now
    )
  ).toMatchObject({
    status: 'best-found',
    lines: [{ productId: firstNeed.productId, supplierId: first, packs: 2 }],
    engine: {
      blockers: [],
      offerEvidence: [
        {
          productId: firstNeed.productId,
          references: expect.arrayContaining([
            expect.objectContaining({
              supplierId: second,
              reason:
                'Le relevé du jour de cette référence n’a pas pu être lu : actualisez le catalogue du fournisseur.'
            })
          ])
        }
      ]
    }
  })

  const missingAvailability = offers.map((offer) =>
    offer.product.supplierId === 'metro' ? { ...offer, deliveryOn: null } : offer
  )
  const missingMetroConditions: DispatchCommercialResolver = (data, asOf) => ({
    ...commercial(data, asOf),
    blockers: data.scenario.suppliers.some(({ id }) => id === 'metro')
      ? ['METRO · Conditions de livraison à confirmer.']
      : []
  })
  expect(
    await planPegolottiBasketFromCurrentEvidence(
      input,
      test.dependencies.store,
      { commercial: missingMetroConditions, offers: missingAvailability },
      now
    )
  ).toMatchObject({
    status: 'incomplete',
    productIds: ['store-metro'],
    engine: {
      issues: [
        {
          kind: 'offer',
          productId: 'store-metro',
          supplierId: 'metro',
          message: 'À confirmer : date de réception.'
        }
      ]
    }
  })
})
