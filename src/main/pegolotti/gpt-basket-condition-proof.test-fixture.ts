import { projectDispatch } from './gpt-basket-result'
import {
  createGptDispatchRegistry,
  prepareGptCommercialProgram,
  runGptDispatch,
  type GptDispatchCommercialRule,
  type GptDispatchCommercialSelector,
  type GptDispatchData,
  type GptDispatchInvoiceReport,
  type GptDispatchScenario
} from './gpt-dispatch/engine'

export const supplierId = 'metro'
export const offerId = 'pack-flour'
export const clause = 'Remise de 10 % sur ce carton de farine.'
export const fixtureReportMarker = 'Identifiant interne de recette, absent du reçu'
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

export function buildGptBasketConditionFixture(productId = 'flour') {
  const scenario: GptDispatchScenario = {
    format: 'offers-v4',
    asOf: '2026-11-20',
    items: [
      {
        id: 'need-flour',
        productKey: 'store:flour',
        name: 'Farine',
        demand: 3,
        unit: 'piece',
        deadline: 1
      }
    ],
    suppliers: [
      {
        id: supplierId,
        name: 'METRO',
        agreementText:
          'Port de 8 € HT si le net est inférieur à 91 € HT. Avoir différé de 2 % du net dans 7 jours. RFA rétroactive de 1 % dès 1 000 € HT.'
      }
    ],
    offers: [
      {
        id: offerId,
        supplierId,
        name: 'Carton de farine',
        productKey: 'store:flour',
        packQuantity: 3,
        packUnit: 'piece',
        price: 100,
        priceBasis: 'pack',
        taxBasis: 'HT',
        vatRate: 10,
        priceKind: 'current',
        availability: 'available',
        stock: 1,
        availableDay: 0,
        deliveryDays: 0,
        validUntilDay: 1,
        conditionsText: clause
      }
    ],
    compatibilities: [{ needId: 'need-flour', offerId, kind: 'exact', decision: 'accepted' }]
  }
  const report: GptDispatchInvoiceReport & { internalReference: string } = {
    supplier: supplierId,
    status: 'COMPLETE',
    totals: { eligibleTurnoverHt: 940 },
    rebate: {
      mode: 'retroactive',
      tiers: [
        { thresholdHt: 0, ratePercent: 0 },
        { thresholdHt: 1000, ratePercent: 1 }
      ]
    },
    period: { start: '2026-01-01', end: '2026-12-31' },
    internalReference: fixtureReportMarker
  }
  const data: GptDispatchData = {
    scenario,
    registry: createGptDispatchRegistry(scenario),
    catalog: {
      products: [{ id: productId, unit: 'piece' }],
      needProducts: [{ needId: 'need-flour', productId }]
    },
    commercialWorkspace: {
      format: 'commercial-v7',
      buyer: { paymentDays: 0, horizonDays: 90 },
      offerFacts: []
    },
    invoiceContext: { reports: [report] }
  }
  const checked = prepareGptCommercialProgram(data, supplierId, {
    supplier: supplierId,
    status: 'supported',
    generalCitationIds: ['AGREEMENT_001'],
    unsupported: [],
    ambiguities: [],
    rebate: {
      basis: 'net',
      selector,
      timing: { anchor: 'period_end', days: 0, certain: true },
      citationIds: ['AGREEMENT_001', 'INVOICE_001']
    },
    rules: [
      rule({
        id: 'flour-discount',
        kind: 'discount',
        scope: 'offer_delivery',
        rate: 10,
        citationIds: ['OFFER001_001']
      }),
      rule({
        id: 'freight',
        kind: 'fee',
        amount: 8,
        when: { anyOf: [{ allOf: [{ metric: 'net_eur', op: 'lt', value: 91, selector }] }] }
      }),
      rule({
        id: 'future-credit',
        kind: 'deferred_credit',
        rate: 2,
        timing: { anchor: 'order', days: 7, certain: true }
      })
    ]
  })
  if (!checked.sourceKey || !checked.program) {
    throw new Error(JSON.stringify(checked.violations))
  }
  const entry = { supplierId, sourceKey: checked.sourceKey, program: checked.program }
  data.registry.commercialPrograms = [entry]
  const snapshot = { data, settings: {} }
  const run = runGptDispatch(snapshot)
  const selected = run.selected
  const quote = selected?.nativeQuotes[0]
  if (!selected || !quote) {
    throw new Error('Le moteur natif n’a renvoyé aucun devis de recette.')
  }
  const agreement = {
    agreementVersion: 3,
    effectiveFrom: '2026-11-01',
    effectiveUntil: null,
    sourceKey: checked.sourceKey
  }
  const result = projectDispatch(
    snapshot,
    run,
    new Map([[offerId, 'portal-flour']]),
    new Map([['need-flour', productId]]),
    'current',
    new Map([[supplierId, agreement]])
  )
  if (!('suppliers' in result)) {
    throw new Error('Le résultat natif de recette devrait contenir un devis.')
  }
  return { agreement, entry, quote, lines: selected.lines, result, snapshot }
}
