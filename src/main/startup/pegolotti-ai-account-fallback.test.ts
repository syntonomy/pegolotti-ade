import { describe, expect, it, vi } from 'vitest'
import type { ProviderRateLimits } from '../../shared/agent-usage/rate-limits/rate-limit-types'
import type { PegolottiAiAccountPlan } from '../../shared/pegolotti-ai-account-plan'
import {
  createPegolottiAiAccountFallback,
  nextPegolottiCodexAccount,
  type PegolottiAiAccountAuthorization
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

  it('tries the computer sign-in when no spent window survived a restart', () => {
    expect(
      nextPegolottiCodexAccount({
        plan,
        activeAccountId: 'b',
        readings: new Map(),
        spentUntil: new Map([['b', RESETS_AT]]),
        now: NOW
      })
    ).toBeNull()
  })
})

describe('createPegolottiAiAccountFallback', () => {
  function setup(authorize: () => Promise<PegolottiAiAccountAuthorization>) {
    let active: string | null = null
    const select = vi.fn(async (accountId: string | null) => {
      active = accountId
    })
    const fallback = createPegolottiAiAccountFallback({
      plan: () => ({ ...plan, backupCodexAccountIds: ['b'] }),
      activeAccountId: () => active,
      readings: async () => new Map([['b', reading(10)]]),
      select,
      authorize,
      now: () => NOW,
      log: () => {}
    })
    const spent = [{ sessionId: 's1', resetsAt: RESETS_AT, turnEndedAt: NOW - 1000 }]
    return { fallback: () => fallback(spent), select }
  }

  it('switches back for good when the sharing permission refuses the backup', async () => {
    const { fallback, select } = setup(async () => 'refused')
    expect(await fallback()).toBe(false)
    expect(await fallback()).toBe(false)
    expect(select.mock.calls).toEqual([['b'], [null]])
  })

  it('switches back and retries later when the destination cannot be resolved now', async () => {
    const authorize = vi
      .fn<() => Promise<PegolottiAiAccountAuthorization>>()
      .mockRejectedValueOnce(new Error('probe failed'))
      .mockResolvedValueOnce('unavailable')
      .mockResolvedValueOnce('allowed')
    const { fallback, select } = setup(authorize)
    await expect(fallback()).rejects.toThrow('probe failed')
    expect(await fallback()).toBe(false)
    expect(await fallback()).toBe(true)
    expect(select.mock.calls).toEqual([['b'], [null], ['b'], [null], ['b']])
  })
})
