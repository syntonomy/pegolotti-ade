import { expect, it } from 'vitest'
import type { PegolottiDeclaredAnnualRebate } from '../../shared/pegolotti-declared-commercial-conditions'
import type { DeclaredDispatchCondition } from './declared-dispatch-pricing'
import { withCommercialEvidence } from './gpt-basket-commercial-application'
import {
  buildGptBasketConditionFixture,
  offerId,
  supplierId
} from './gpt-basket-condition-proof.test-fixture'
import { projectDispatch } from './gpt-basket-result'
import { runGptDispatch, type GptDispatchCommercialProgram } from './gpt-dispatch/engine'

const period = { start: '2026-01-01', end: '2026-12-31' }
const tier = { thresholdHt: 1000, ratePercent: 1 }

function dispatch(
  annualRebate?: PegolottiDeclaredAnnualRebate,
  undated = false,
  category?: 'Farines' | 'Sauces' | null
) {
  const { entry, snapshot } = buildGptBasketConditionFixture()
  const { supplier, rules, rebate } = entry.program as GptDispatchCommercialProgram
  const program: GptDispatchCommercialProgram = {
    supplier,
    status: 'supported',
    generalCitationIds: ['AGREEMENT_001'],
    unsupported: [],
    ambiguities: [],
    rebate: { ...rebate, citationIds: ['AGREEMENT_001'] },
    rules: rules.map((rule) => {
      if (undated && rule.kind === 'deferred_credit') {
        return { ...rule, timing: { ...rule.timing, anchor: 'delivery' } }
      }
      if (category !== undefined && rule.kind === 'discount') {
        return { ...rule, selector: { ...rule.selector, allTags: ['Farines'] } }
      }
      return rule
    })
  }
  const declaration: DeclaredDispatchCondition = {
    supplierId,
    revision: 4,
    updatedAt: '2026-11-20T08:00:00.000Z',
    example: false,
    text: 'Avoir de 2 % du net à 7 jours. Port de 8 € HT sous 91 € HT net. Versement de la RFA le 31 décembre.',
    program,
    annualRebate
  }
  const applied = withCommercialEvidence(
    {
      ...snapshot.data,
      ...(undated && { invoiceContext: { undatedReceptionOfferIds: [offerId] } }),
      ...(category !== undefined && {
        commercialWorkspace: {
          format: 'commercial-v7' as const,
          buyer: null,
          catalogueCategories: { [supplierId]: ['Farines', 'Sauces'] },
          offerFacts: category ? [{ offerId, tags: [category], tagsKnown: true }] : []
        }
      })
    },
    snapshot.data.scenario.asOf,
    new Map([[supplierId, declaration]])
  )
  expect(applied.blockers).toEqual([])
  const configured = { data: applied.data, settings: applied.settings }
  const run = runGptDispatch(configured)
  return projectDispatch(
    configured,
    run,
    new Map(),
    new Map(),
    'current',
    applied.conditionAgreements
  )
}

it.each([
  ['retroactive', 1030, 8590],
  ['progressive', 30, 9590]
] as const)(
  'accounts for the declared %s annual rebate at the correct purchase cost',
  (mode, expectedRebate, expectedCost) => {
    const result = dispatch({
      status: 'declared',
      mode,
      tiers: [tier],
      period,
      eligibleTurnoverHt: 940
    })

    expect(result).toMatchObject({
      payableCents: 9800,
      deferredCreditCents: 180,
      incrementalRebateCents: expectedRebate,
      economicCostHtCents: expectedCost,
      suppliers: [
        {
          supplierId,
          deliveryCents: 800,
          discountCents: 1000,
          declaredConditions: {
            annualRebate: 'declared',
            annualRebateDetails: { mode, period, eligibleTurnoverHt: 940, includedInEconomic: true }
          },
          conditionProof: {
            rules: expect.arrayContaining([
              expect.objectContaining({
                kind: 'incremental_rebate',
                citations: [{ id: 'AGREEMENT_001', kind: 'agreement', excerpt: expect.any(String) }]
              })
            ])
          }
        }
      ]
    })
  }
)

it('keeps the declared credit while an unknown annual turnover remains ineligible', () => {
  const result = dispatch({ status: 'declared', mode: 'retroactive', tiers: [tier], period })

  expect(result).toMatchObject({
    payableCents: 9800,
    deferredCreditCents: 180,
    economicCostHtCents: 9620,
    suppliers: [{ declaredConditions: { annualRebate: 'unknown' } }]
  })
  expect(result).not.toHaveProperty('incrementalRebateCents', expect.any(Number))
})

it.each([
  ['Farines', 9800],
  ['Sauces', 10000]
] as const)('applies category terms to matching live catalogue labels (%s)', (category, cents) => {
  expect(dispatch({ status: 'none' }, false, category)).toMatchObject({ payableCents: cents })
})

it('keeps a category rule unresolved if the live offer has no category', () => {
  const result = dispatch({ status: 'none' }, false, null)
  expect(result).not.toHaveProperty('payableCents', expect.any(Number))
})

it('does not count delivery-dependent benefits when only the current price is verified', () => {
  const result = dispatch(
    { status: 'declared', mode: 'retroactive', tiers: [tier], period, eligibleTurnoverHt: 940 },
    true
  )

  expect(result).toMatchObject({
    payableCents: 9800,
    deferredCreditCents: 0,
    suppliers: [
      {
        declaredConditions: { annualRebate: 'unknown' },
        conditionProof: {
          rules: expect.arrayContaining([
            expect.objectContaining({
              kind: 'deferred_credit',
              amountHtEur: 1.8,
              includedInEconomic: false
            })
          ])
        }
      }
    ]
  })
})
