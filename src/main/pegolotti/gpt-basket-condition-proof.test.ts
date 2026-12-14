import { expect, it } from 'vitest'
import { PEGOLOTTI_DEMO_PRODUCTS } from '../../shared/pegolotti-demo-basket'
import Database from '../sqlite/sync-database'
import {
  initializePegolottiBasketReceipts,
  PegolottiBasketReceiptStore
} from './basket-receipt-store'
import { projectGptBasketConditionProof } from './gpt-basket-condition-proof'
import { calculatePegolottiDemoBasket } from './pegolotti-demo-basket'
import {
  buildGptBasketConditionFixture as fixture,
  supplierId,
  offerId,
  clause,
  fixtureReportMarker
} from './gpt-basket-condition-proof.test-fixture'

it('keeps native fee, immediate discount, deferred credit and marginal rebate with their exact source', () => {
  const { agreement, entry, quote, lines } = fixture()
  const proof = projectGptBasketConditionProof(agreement, entry, quote, lines)
  expect(proof).toMatchObject({
    agreementVersion: 3,
    rules: [
      {
        ruleId: 'flour-discount',
        amountHtEur: 10,
        exactAmount: { numerator: '10', denominator: '1' },
        basisHtEur: 100,
        ratePercent: 10,
        product: { productId: 'flour', offerId },
        citations: [{ id: 'OFFER001_001', kind: 'offer_conditions', excerpt: clause, offerId }]
      },
      { ruleId: 'freight', amountHtEur: 8, basisHtEur: 90 },
      {
        ruleId: 'future-credit',
        amountHtEur: 1.8,
        basis: 'net',
        ratePercent: 2,
        includedInEconomic: true
      },
      {
        ruleId: 'annual_rebate',
        amountHtEur: 10.3,
        includedInEconomic: true,
        citations: [
          { id: 'AGREEMENT_001', kind: 'agreement' },
          {
            id: 'INVOICE_001',
            kind: 'invoice_report',
            period: { start: '2026-01-01', end: '2026-12-31' }
          }
        ]
      }
    ]
  })
  expect(proof?.rules[2]).not.toHaveProperty('basisHtEur')
  expect(JSON.stringify(proof)).not.toContain(fixtureReportMarker)
})

it('refuses a changed programme key or displaced citation and omits an ambiguous exact product', () => {
  const { agreement, entry, quote, lines } = fixture()
  expect(
    projectGptBasketConditionProof(
      { ...agreement, sourceKey: 'different-source-key' },
      entry,
      quote,
      lines
    )
  ).toBeNull()
  const wrongCitation = {
    ...quote,
    trace:
      quote.trace?.map((row) =>
        row.rule === 'flour-discount' ? { ...row, citationIds: ['AGREEMENT_001'] } : row
      ) ?? null
  }
  expect(projectGptBasketConditionProof(agreement, entry, wrongCitation, lines)).toBeNull()
  expect(
    projectGptBasketConditionProof(agreement, entry, quote, [
      ...lines,
      { ...lines[0]!, productId: 'different-product' }
    ])?.rules[0]
  ).not.toHaveProperty('product')
})

it('keeps the selected commercial proof on the saved receipt without live cart access', (ctx) => {
  const { result } = fixture()
  expect(result).toMatchObject({
    payableCents: 9800,
    suppliers: [{ supplierId, conditionProof: { agreementVersion: 3 } }]
  })
  const db = new Database(':memory:')
  ctx.onTestFinished(() => db.close())
  initializePegolottiBasketReceipts(db)
  const store = new PegolottiBasketReceiptStore((work) => work(db))
  const receipt = store.record({
    draftRevision: 'conditions-draft-1',
    commercialRevision: 'conditions-version-3',
    result: { ...result, cartPlanId: 'confirmation-exclue-du-reçu' }
  })
  const historicalReading = store.find(receipt.receiptId)
  expect(historicalReading).toMatchObject({
    commercialRevision: 'conditions-version-3',
    result: { suppliers: [{ conditionProof: { agreementVersion: 3 } }] }
  })
  expect(historicalReading?.result).not.toHaveProperty('cartPlanId')
})

it('exposes the GPT discount and shipping rule from the confirmed fictitious declaration', async () => {
  const result = await calculatePegolottiDemoBasket([
    { productId: PEGOLOTTI_DEMO_PRODUCTS[0].id, quantity: 5 }
  ])

  expect(result).toMatchObject({
    suppliers: [
      {
        supplierId: 'grossiste-alpha',
        declaredConditions: { revision: 1, example: true },
        conditionProof: {
          agreementVersion: 1,
          rules: expect.arrayContaining([
            expect.objectContaining({
              kind: 'discount',
              amountHtEur: 0.18,
              ratePercent: 2,
              exactAmount: { numerator: '23', denominator: '125' }
            }),
            expect.objectContaining({
              kind: 'minimum',
              basis: 'net',
              basisHtEur: 9.02,
              minimumHtEur: 5
            }),
            expect.objectContaining({ kind: 'fee', amountHtEur: 2.5 })
          ])
        }
      }
    ]
  })
})
