import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import { initializePegolottiBasketCartApplication } from './basket-cart-application-store'
import {
  DeclaredCommercialConditions,
  initializeDeclaredCommercialConditions
} from './declared-commercial-conditions'
import { withCommercialEvidence } from './gpt-basket-commercial-application'
import {
  buildGptBasketConditionFixture,
  supplierId
} from './gpt-basket-condition-proof.test-fixture'
import { projectDispatch } from './gpt-basket-result'
import { runGptDispatch, type GptDispatchCommercialProgram } from './gpt-dispatch/engine'

it('applies only the amended freight and retains the exact original discount and credit', (ctx) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  ctx.onTestFinished(() => {
    vi.useRealTimers()
  })
  vi.setSystemTime(new Date('2026-11-18T08:00:00.000Z'))
  const db = new Database(':memory:')
  ctx.onTestFinished(() => db.close())
  db.exec("CREATE TABLE suppliers (id TEXT PRIMARY KEY); INSERT INTO suppliers VALUES ('metro')")
  initializeDeclaredCommercialConditions(db)
  initializePegolottiBasketCartApplication(db)
  const conditions = new DeclaredCommercialConditions((visit) => visit(db))
  const { entry, snapshot } = buildGptBasketConditionFixture()
  const { rules, rebate } = entry.program as GptDispatchCommercialProgram
  const program: GptDispatchCommercialProgram = {
    supplier: supplierId,
    status: 'supported',
    rules,
    rebate: { ...rebate, citationIds: ['AGREEMENT_001'] },
    generalCitationIds: ['AGREEMENT_001'],
    unsupported: [],
    ambiguities: []
  }
  const source = {
    kind: 'contract' as const,
    fileName: 'Accord.pdf',
    sha256: 'a'.repeat(64),
    importedAt: '2026-11-18T08:00:00.000Z',
    edited: false
  }
  const agreement = conditions.importContract(supplierId, 0, {
    text: snapshot.data.scenario.suppliers[0].agreementText,
    source
  })
  const base = conditions.propose(supplierId, {
    revision: agreement.revision,
    program,
    summary: 'Accord de départ',
    annualRebate: {
      status: 'declared',
      mode: 'retroactive',
      tiers: [{ thresholdHt: 1000, ratePercent: 1 }],
      eligibleTurnoverHt: 940,
      period: { start: '2026-01-01', end: '2026-12-31' }
    }
  })
  conditions.confirm(supplierId, agreement.revision, base.proposal!.id)
  const quote = 'Le port de 8 € HT est remplacé par 14 € HT, sous le même seuil.'
  const unsigned = conditions.importContract(supplierId, agreement.revision, {
    text: quote,
    source: { ...source, fileName: 'Avenant.pdf', sha256: 'b'.repeat(64) }
  })
  const effectiveFrom = '2026-11-20'
  const { baseFingerprint } = conditions.amendmentContext(
    supplierId,
    unsigned.revision,
    effectiveFrom
  )
  const patch = {
    revision: unsigned.revision,
    program: { ...program, rules: [{ ...rules.find(({ id }) => id === 'freight'), amount: 14 }] },
    summary: 'Port révisé',
    amendment: {
      baseFingerprint,
      effectiveFrom,
      edits: [{ ruleId: 'freight', action: 'replace', quote }]
    }
  }
  expect(() =>
    conditions.propose(supplierId, {
      ...patch,
      amendment: { ...patch.amendment, baseFingerprint: 'c'.repeat(64) }
    })
  ).toThrow('conditions de référence ont changé')
  const prepared = conditions.propose(supplierId, patch)
  expect(() =>
    conditions.confirm(supplierId, unsigned.revision, prepared.proposal!.id, {
      effectiveFrom: '2026-11-21'
    })
  ).toThrow('date ou les conditions')
  conditions.confirm(supplierId, unsigned.revision, prepared.proposal!.id)
  const before = new Date('2026-11-19T22:59:59.000Z')
  const after = new Date('2026-11-19T23:00:00.000Z')
  expect(conditions.activeFor(supplierId, before)?.versionId).toBe(base.proposal!.id)
  const active = conditions.activeFor(supplierId, after)!
  expect(active.versionId).toBe(prepared.proposal!.id)
  const applied = withCommercialEvidence(
    snapshot.data,
    effectiveFrom,
    new Map([[supplierId, active]])
  )
  expect(applied.blockers).toEqual([])
  const configured = { data: applied.data, settings: applied.settings }
  const result = projectDispatch(
    configured,
    runGptDispatch(configured),
    new Map(),
    new Map(),
    'current',
    applied.conditionAgreements
  )
  expect(result).toMatchObject({
    payableCents: 10400,
    deferredCreditCents: 180,
    incrementalRebateCents: 1030,
    suppliers: [
      {
        conditionProof: {
          effectiveFrom,
          contractDocuments: [
            { kind: 'agreement', source: { fileName: 'Accord.pdf', sha256: 'a'.repeat(64) } },
            { kind: 'amendment', source: { fileName: 'Avenant.pdf', sha256: 'b'.repeat(64) } }
          ],
          rules: expect.arrayContaining([
            expect.objectContaining({
              ruleId: 'freight',
              citations: [
                {
                  id: 'AGREEMENT_002',
                  kind: 'agreement',
                  excerpt: quote,
                  documents: [
                    expect.objectContaining({
                      kind: 'amendment',
                      source: expect.objectContaining({ fileName: 'Avenant.pdf' })
                    })
                  ]
                }
              ]
            }),
            expect.objectContaining({
              ruleId: 'future-credit',
              citations: [
                expect.objectContaining({
                  documents: [
                    expect.objectContaining({
                      kind: 'agreement',
                      source: expect.objectContaining({ fileName: 'Accord.pdf' })
                    })
                  ]
                })
              ]
            })
          ])
        }
      }
    ]
  })
})
