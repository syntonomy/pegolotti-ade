import { describe, expect, it, vi } from 'vitest'
import type { ProviderRateLimits } from '../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  createPegolottiAgentQueueRecovery,
  type PegolottiQueueRecoveryHost
} from './pegolotti-agent-queue-recovery'

const NOW = Date.parse('2026-12-12T10:00:00Z')
const RESETS_AT = Date.parse('2026-12-13T16:57:00Z')

function setup(sessionUsedPercent: number, switchTo?: number) {
  const queuedMessagesResume = vi.fn(async () => ({ ok: true, value: { resumed: true } }))
  const host: PegolottiQueueRecoveryHost = {
    deps: { store: { getRecord: () => ({ lease: { runtimeFence: 3 } }) } },
    conversation: async () => ({
      journal: {
        queuedMessages: {
          pauses: async () => [{ reason: 'failed', since: { epoch: 'e1', sequence: 41 } }]
        },
        reads: {
          usageLimitCut: async () => ({
            turnItemId: 'turn-1',
            resetsAt: RESETS_AT,
            turnEndedAt: NOW - 60_000,
            chain: 0
          }),
          statusState: async () => ({ turnFailure: { kind: 'usageLimitReached' } })
        }
      }
    }),
    usageLimitContinue: { readState: () => undefined },
    queuedMessagesResume
  }
  let reading: ProviderRateLimits = {
    provider: 'codex',
    session: {
      usedPercent: sessionUsedPercent,
      windowMinutes: 300,
      resetsAt: RESETS_AT,
      resetDescription: null
    },
    weekly: null,
    updatedAt: NOW,
    error: null,
    status: 'ok'
  }
  const recover = createPegolottiAgentQueueRecovery({
    host: () => host,
    sessionIds: async () => ['s1'],
    accountReading: async () => reading,
    sharingAllowed: async () => false,
    ...(switchTo !== undefined && {
      switchAccount: async () => {
        reading = { ...reading, session: { ...reading.session!, usedPercent: switchTo } }
        return true
      }
    }),
    now: () => NOW,
    log: () => {}
  })
  return { recover, queuedMessagesResume }
}

describe('createPegolottiAgentQueueRecovery', () => {
  it('resumes a queue held by a usage-limit failure once the account has room again', async () => {
    const { recover, queuedMessagesResume } = setup(12)
    expect(await recover('accounts')).toBe(false)
    await recover('accounts')
    expect(queuedMessagesResume).toHaveBeenCalledTimes(1)
    expect(queuedMessagesResume).toHaveBeenCalledWith(
      { callerKey: 'pegolotti-queue-recovery:s1' },
      { envelope: expect.objectContaining({ sessionId: 's1', expectedRuntimeFence: 3 }) }
    )
  })

  it('resumes the queue on the backup account once the spent one is switched away', async () => {
    const { recover, queuedMessagesResume } = setup(100, 8)
    expect(await recover('turn-failed')).toBe(false)
    expect(queuedMessagesResume).toHaveBeenCalledTimes(1)
  })

  it('keeps the queue held while the only account is still spent until a later reset', async () => {
    const { recover, queuedMessagesResume } = setup(100)
    expect(await recover('periodic')).toBe(true)
    expect(queuedMessagesResume).not.toHaveBeenCalled()
  })
})
