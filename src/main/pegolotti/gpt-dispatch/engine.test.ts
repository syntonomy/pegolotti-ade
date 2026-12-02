import { expect, it } from 'vitest'
import { projectDispatch } from '../gpt-basket-result'
import {
  createGptDispatchRegistry,
  prepareArchivedGptDispatch,
  prepareGptCommercialProgram,
  quoteGptCommercialBasket,
  runGptDispatch,
  type GptDispatchCommercialProgram,
  type GptDispatchCommercialRule,
  type GptDispatchCommercialSelector,
  type GptDispatchData,
  type GptDispatchScenario,
  type GptDispatchSettings
} from './engine'

const selector: GptDispatchCommercialSelector = {
  allTags: [],
  anyTags: [],
  excludeTags: [],
  offerIds: []
}

function rule(
  input: Pick<GptDispatchCommercialRule, 'id' | 'kind'> & Partial<GptDispatchCommercialRule>
): GptDispatchCommercialRule {
  return {
    scope: 'supplier',
    selector,
    when: { anyOf: [] },
    basis: 'net',
    rate: 0,
    amount: 0,
    quantity: 0,
    priority: 1,
    stacking: 'successive',
    exclusiveGroup: '',
    timing: { anchor: 'order', days: 0, certain: true },
    citationIds: ['AGREEMENT_001'],
    ...input
  }
}

function program(
  supplier: string,
  rules: GptDispatchCommercialRule[]
): GptDispatchCommercialProgram {
  return {
    supplier,
    status: 'supported',
    rules,
    rebate: {
      basis: 'net',
      selector,
      timing: { anchor: supplier === 'a' ? 'period_end' : 'order', days: 0, certain: true },
      citationIds: ['AGREEMENT_001', 'INVOICE_001']
    },
    generalCitationIds: ['AGREEMENT_001'],
    unsupported: [],
    ambiguities: []
  }
}

it('dispatches a basket using document-bound discounts, marginal RFA, stock capacity and TTC reserve', () => {
  const dynamicSupplier = 'connector-0123456789abcde0'
  const fixtures = [
    {
      id: 'a',
      price: 100,
      footprint: 8,
      terms:
        'Remise immédiate 10 % du net. Port 8 € HT si net < 90 € HT. RFA rétroactive de 1 % dès 1 000 € HT, versée le 31 décembre. Paiement à réception.'
    },
    {
      id: dynamicSupplier,
      price: 75,
      footprint: 11,
      terms: 'Pas de port, de remise ni de RFA. Paiement à réception.'
    },
    {
      id: 'c',
      price: 95,
      footprint: 8,
      terms:
        'Pas de port ni de RFA. Avoir certain de 20 € dans 7 jours à compter de la commande. Paiement à réception.'
    }
  ]
  const scenario: GptDispatchScenario = {
    format: 'offers-v4',
    asOf: '2026-11-20',
    items: [
      {
        id: 'need',
        productKey: 'store:flour',
        name: 'Farine',
        demand: 3,
        unit: 'piece',
        deadline: 1
      }
    ],
    suppliers: fixtures.map(({ id, terms }) => ({
      id,
      name: id === dynamicSupplier ? 'METRO' : id.toUpperCase(),
      agreementText: terms
    })),
    offers: fixtures.map(({ id, price }) => ({
      id: `pack-${id}`,
      supplierId: id,
      name: 'Carton de 3 sachets de farine',
      productKey: 'store:flour',
      packQuantity: 3,
      packUnit: 'piece',
      price,
      priceBasis: 'pack',
      taxBasis: 'HT',
      vatRate: 10,
      priceKind: 'current',
      availability: 'available',
      stock: 1,
      availableDay: 0,
      deliveryDays: 0,
      validUntilDay: 1
    })),
    compatibilities: fixtures.map(({ id }) => ({
      needId: 'need',
      offerId: `pack-${id}`,
      kind: 'exact',
      decision: 'accepted'
    }))
  }
  const data: GptDispatchData = {
    scenario,
    registry: createGptDispatchRegistry(scenario),
    catalog: {
      products: [{ id: 'flour', unit: 'piece' }],
      needProducts: [{ needId: 'need', productId: 'flour' }]
    },
    commercialWorkspace: {
      format: 'commercial-v7',
      buyer: { paymentDays: 0, horizonDays: 90 },
      offerFacts: []
    },
    invoiceContext: {
      reports: [
        {
          supplier: 'a',
          status: 'COMPLETE',
          totals: { eligibleTurnoverHt: 940 },
          rebate: {
            mode: 'retroactive',
            tiers: [
              { thresholdHt: 0, ratePercent: 0 },
              { thresholdHt: 1000, ratePercent: 1 }
            ]
          },
          period: { start: '2026-01-01', end: '2026-12-31' }
        },
        {
          supplier: dynamicSupplier,
          status: 'COMPLETE',
          totals: { eligibleTurnoverHt: 0 },
          rebate: { mode: 'none', tiers: [] }
        },
        {
          supplier: 'c',
          status: 'COMPLETE',
          totals: { eligibleTurnoverHt: 0 },
          rebate: { mode: 'none', tiers: [] }
        }
      ]
    }
  }
  const commercialPrograms = [
    program('a', [
      rule({ id: 'trade-discount', kind: 'discount', rate: 10 }),
      rule({
        id: 'freight-below-franco',
        kind: 'fee',
        amount: 8,
        when: {
          anyOf: [{ allOf: [{ metric: 'net_eur', op: 'lt', value: 90, selector }] }]
        }
      })
    ]),
    program(dynamicSupplier, []),
    program('c', [
      rule({
        id: 'supplier-credit',
        kind: 'deferred_credit',
        amount: 20,
        timing: { anchor: 'order', days: 7, certain: true }
      })
    ])
  ].map((entry) => {
    const checked = prepareGptCommercialProgram(data, entry.supplier, entry)
    if (!checked.supported || !checked.sourceKey || !checked.program) {
      throw new Error(JSON.stringify(checked.violations))
    }
    return { supplierId: entry.supplier, sourceKey: checked.sourceKey, program: checked.program }
  })
  data.registry.commercialPrograms = commercialPrograms
  const settings: GptDispatchSettings = {
    limits: { maxExtraPercent: 0 },
    stock: {
      enabled: true,
      zones: [{ id: 'shelf', name: 'Étagère', capacity: 15, occupied: 5, unit: 'kg' }],
      offerFootprints: fixtures.map(({ id, footprint }) => ({
        offerId: `pack-${id}`,
        zoneId: 'shelf',
        perPack: footprint
      }))
    },
    treasury: { enabled: true, availableAmount: 120, reserveAmount: 20, taxBasis: 'TTC' }
  }

  const selected = runGptDispatch({ data, settings }).selected
  expect(selected).toMatchObject({
    lines: [{ supplierId: 'a', offerId: 'pack-a', packs: 1, quantity: 3 }],
    totals: { supplierCashEur: 99, directCashEur: 99, economicEur: 79.7 },
    controls: { stock: { status: 'passed' }, treasury: { status: 'passed' } },
    stockUsage: [{ zoneId: 'shelf', quantity: 8, unit: 'kg' }],
    metrics: { incrementalRfaEur: 10.3 }
  })
  const quote = quoteGptCommercialBasket(selected!.lines, data)
  expect(quote.unresolved).toEqual([])
  expect(quote.totals).toMatchObject({
    gross_eur: 100,
    discount_eur: 10,
    shipping_eur: 0,
    cash_eur: 90,
    incremental_rebate_eur: 10.3
  })
  const withoutStock = { data, settings: { ...settings, stock: { enabled: false } } }
  const connected = runGptDispatch(withoutStock)
  expect(connected.selected?.lines).toMatchObject([{ supplierId: dynamicSupplier }])
  expect(
    projectDispatch(
      withoutStock,
      connected,
      new Map([[`pack-${dynamicSupplier}`, 'exact-portal-reference']]),
      new Map([['need', 'flour']]),
      'current'
    )
  ).toMatchObject({
    lines: [{ supplierId: dynamicSupplier, supplierProductId: 'exact-portal-reference', packs: 1 }],
    suppliers: [{ supplierId: dynamicSupplier }]
  })
  expect(
    runGptDispatch({
      data,
      settings: {
        ...settings,
        treasury: { enabled: false, availableAmount: null, reserveAmount: 0 }
      }
    }).selected?.lines
  ).toMatchObject([{ supplierId: 'c' }])

  const [entry, ...remainingEntries] = commercialPrograms
  const archivedProgram = {
    ...entry!.program,
    source: {
      ...entry!.program.source,
      offerConditions: entry!.program.source.offerConditions.map((condition) => ({
        ...condition,
        referenceFacts: { reference: 'archived-product-reference' }
      }))
    }
  }
  const historical = (programWithArchiveSource: typeof archivedProgram) => ({
    data: {
      ...data,
      registry: {
        ...data.registry,
        commercialPrograms: [{ ...entry!, program: programWithArchiveSource }, ...remainingEntries]
      }
    },
    settings
  })
  const archive = historical(archivedProgram)
  expect(runGptDispatch(archive).selected).toBeNull()
  expect(runGptDispatch(prepareArchivedGptDispatch(archive)).selected?.totals.directCashEur).toBe(
    99
  )
  expect(archivedProgram.source.offerConditions[0]?.referenceFacts.reference).toBe(
    'archived-product-reference'
  )

  const changedAgreement = historical({
    ...archivedProgram,
    source: {
      ...archivedProgram.source,
      supplier: { ...archivedProgram.source.supplier, agreementText: 'Le prix change.' }
    }
  })
  expect(runGptDispatch(prepareArchivedGptDispatch(changedAgreement)).selected).toBeNull()
})
