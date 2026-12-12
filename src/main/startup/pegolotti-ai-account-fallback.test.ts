import { describe, expect, it, vi } from 'vitest'
import type { ProviderRateLimits } from '../../shared/agent-usage/rate-limits/rate-limit-types'
import type { PegolottiAiAccountPlan } from '../../shared/pegolotti-ai-account-plan'
import {
  createPegolottiAiAccountFallback,
  nextPegolottiCodexAccount
} from './pegolotti-ai-account-fallback'

const NOW = Date.parse('2026-12-10T04:30:00Z')
const RESETS_AT = Date.parse('2026-12-13T16:57:00Z')

const plan: PegolottiAiAccountPlan = {
  primaryCodexAccountId: null,
  backupCodexAccountIds: ['b', 'c'],
  providerName: 'OpenAI',
  endpoint: null,
  disclosureVersion: 1,
  destinationKeys: ['key-a'],
  decidedAt: '2026-12-01T09:00:00Z'
}

function reading(usedPercent: number): ProviderRateLimits {
  return {
    provider: 'codex',
    session: null,
    weekly: { usedPercent, windowMinutes: 10_080, resetsAt: RESETS_AT, resetDescription: null },
    updatedAt: NOW,
    error: null,
    status: 'ok'
  }
}

describe('nextPegolottiCodexAccount', () => {
  it('skips a spent backup and picks the next one with room', () => {
    const readings = new Map([
      ['b', reading(100)],
      ['c', reading(40)]
    ])
    expect(
      nextPegolottiCodexAccount({
        plan,
        activeAccountId: null,
        readings,
        spentUntil: new Map([[null, RESETS_AT]]),
        now: NOW
      })
    ).toBe('c')
  })

  it('returns to the main account once its recorded reset has passed', () => {
    expect(
      nextPegolottiCodexAccount({
        plan,
        activeAccountId: 'c',
        readings: new Map([['b', reading(100)]]),
        spentUntil: new Map([[null, RESETS_AT]]),
        now: RESETS_AT + 1
      })
    ).toBeNull()
  })
})

describe('createPegolottiAiAccountFallback', () => {
  it('switches back when the sharing permission does not cover the backup', async () => {
    let active: string | null = null
    const select = vi.fn(async (accountId: string | null) => {
      active = accountId
    })
    const fallback = createPegolottiAiAccountFallback({
      plan: () => plan,
      activeAccountId: () => active,
      readings: async () => new Map([['b', reading(10)]]),
      select,
      authorize: async () => false,
      now: () => NOW,
      log: () => {}
    })
    expect(
      await fallback([{ sessionId: 's1', resetsAt: RESETS_AT, turnEndedAt: NOW - 1000 }])
    ).toBe(false)
    expect(select.mock.calls).toEqual([['b'], [null]])
  })
})
