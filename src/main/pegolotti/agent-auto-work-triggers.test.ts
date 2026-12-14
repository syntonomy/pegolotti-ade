import { describe, expect, it } from 'vitest'
import {
  nextAgentAutoWorkCheck,
  planAgentAutoWork,
  type AgentAutoWorkObservation
} from './agent-auto-work-triggers'

const now = new Date(2026, 11, 13, 10).getTime()
const day = 24 * 60 * 60_000
const enabled = { conditions: true, purchasing: true, suppliers: true }
const butter = { key: 'butter', name: 'Beurre', amountCents: 1240, minQuantity: 2, quantityStep: 2 }
const observation: AgentAutoWorkObservation = {
  supplierId: 'hfs',
  orderTerms: {
    requirements: [],
    delivery: { sourceUrl: 'https://example.test/livraison', deliveryWeekdays: ['monday'] }
  },
  purchased: [butter],
  catalogueUpdatedAt: new Date(now - 60 * 60_000).toISOString()
}
const empty = { handed: {}, observed: {} }

function seen(source: AgentAutoWorkObservation) {
  return { handed: {}, observed: planAgentAutoWork(source, empty, enabled, now).baseline }
}

describe('planAgentAutoWork', () => {
  it('only records a baseline on the first reading', () => {
    expect(planAgentAutoWork(observation, empty, enabled, now).due).toEqual([])
  })

  it('hands a price change on a bought product to the Purchasing Agent once a day', () => {
    const memory = seen(observation)
    const changed = { ...observation, purchased: [{ ...butter, amountCents: 1310 }] }
    const { due } = planAgentAutoWork(changed, memory, enabled, now)
    expect(due).toEqual([
      expect.objectContaining({
        agent: 'purchasing',
        handed: ['purchasing:hfs:2026-12-13'],
        reasons: ['Prix catalogue modifié sur des produits achetés : Beurre (12,40 € → 13,10 €).']
      })
    ])
    const handed = { ...memory, handed: { 'purchasing:hfs:2026-12-13': now } }
    expect(planAgentAutoWork(changed, handed, enabled, now + 60_000).due).toEqual([])
  })

  it('hands a changed order step or delivery fee to the Conditions Agent', () => {
    const memory = seen(observation)
    const changed = {
      ...observation,
      orderTerms: {
        requirements: [],
        delivery: {
          sourceUrl: 'https://example.test/livraison',
          deliveryFee: { amountCents: 1500, taxBasis: 'HT' as const }
        }
      },
      purchased: [{ ...butter, quantityStep: 6 }]
    }
    expect(planAgentAutoWork(changed, memory, enabled, now).due).toEqual([
      expect.objectContaining({
        agent: 'conditions',
        handed: ['conditions:hfs:2026-12-13'],
        reasons: [
          'Le minimum de commande, le franco ou les frais de livraison publiés ont changé.',
          'Minimum ou pas de commande modifié pour : Beurre.'
        ]
      })
    ])
  })

  it('keeps the baseline without work while the owner turned the agent off', () => {
    const memory = seen(observation)
    const changed = { ...observation, purchased: [{ ...butter, amountCents: 1310 }] }
    const off = { ...enabled, purchasing: false }
    const plan = planAgentAutoWork(changed, memory, off, now)
    expect(plan.due).toEqual([])
    expect(plan.baseline).toEqual({ 'purchasing:hfs': '{"butter":1310}' })
  })

  it('asks the Suppliers Agent about a stale catalogue once a day, never about delivery terms', () => {
    const stale = {
      ...observation,
      orderTerms: { requirements: [] },
      catalogueUpdatedAt: new Date(now - 3 * day).toISOString()
    }
    expect(planAgentAutoWork(stale, seen(stale), enabled, now).due).toEqual([
      expect.objectContaining({
        agent: 'suppliers',
        handed: ['suppliers-stale:hfs:2026-12-13'],
        observed: {}
      })
    ])
    const checked = { ...seen(stale), handed: { 'suppliers-stale:hfs:2026-12-13': now } }
    expect(planAgentAutoWork(stale, checked, enabled, now + 60_000).due).toEqual([])
    expect(planAgentAutoWork(stale, checked, enabled, now + day).due).toEqual([
      expect.objectContaining({ handed: ['suppliers-stale:hfs:2026-12-14'] })
    ])
  })

  it('reads a catalogue again when it turns stale, then the next day', () => {
    const updatedAt = new Date(now - day).toISOString()
    expect(nextAgentAutoWorkCheck(updatedAt, now)).toBe(now + day + 1)
    expect(nextAgentAutoWorkCheck(updatedAt, now + 2 * day)).toBe(new Date(2026, 11, 16).getTime())
  })
})
