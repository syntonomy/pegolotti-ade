import { describe, expect, it, vi } from 'vitest'
import type { ProviderRateLimits } from '../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  createPegolottiAgentQueueRecovery,
  type PegolottiQueueRecoveryHost
} from './pegolotti-agent-queue-recovery'

const NOW = Date.parse('2026-12-12T10:00:00Z')
const RESETS_AT = Date.parse('2026-12-13T16:57:00Z')

function setup(
  sessionUsedPercent: number,
  switchTo?: number,
  owed?: {
    resetsAt?: number
    reading?: boolean
    now?: number
    hostState?: 'scheduled' | 'failed'
    cancelled?: boolean
  }
) {
  const queuedMessagesResume = vi.fn(async () => ({ ok: true, value: { resumed: true } }))
  const send = vi.fn(async () => ({ ok: true }))
  const host: PegolottiQueueRecoveryHost = {
    deps: {
      store: {
        getRecord: () => ({
          lease: { runtimeFence: 3 },
          ...(owed?.cancelled && { usageLimitContinueCancel: { turnItemId: 'turn-1' } })
        })
      }
    },
    conversation: async () => ({
      journal: {
        queuedMessages: {
          pauses: async () =>
            owed ? [] : [{ reason: 'failed', since: { epoch: 'e1', sequence: 41 } }]
        },
        reads: {
          usageLimitCut: async () => ({
            turnItemId: 'turn-1',
            ...(owed
              ? owed.resetsAt !== undefined && { resetsAt: owed.resetsAt }
              : { resetsAt: RESETS_AT }),
            turnEndedAt: NOW - 60_000,
            chain: 0
          }),
          statusState: async () => ({ turnFailure: { kind: 'usageLimitReached' } })
        }
      }
    }),
    usageLimitContinue: {
      readState: () =>
        owed?.hostState && { turnItemId: 'turn-1', resetsAt: RESETS_AT, state: owed.hostState }
    },
    queuedMessagesResume,
    send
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
  const switchAccount = vi.fn(async () => {
    reading = { ...reading, session: { ...reading.session!, usedPercent: switchTo ?? 100 } }
    return true
  })
  const recover = createPegolottiAgentQueueRecovery({
    host: () => host,
    sessionIds: async () => ['s1'],
    accountReading: async () => (owed?.reading === false ? null : reading),
    sharingAllowed: async () => false,
    owesWork: () => owed !== undefined,
    ...(switchTo !== undefined && { switchAccount }),
    now: () => owed?.now ?? NOW,
    log: () => {}
  })
  return { recover, queuedMessagesResume, send, switchAccount }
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

  it('continues owed work its usage limit cut once the stated reset passed', async () => {
    const { recover, send } = setup(100, undefined, {
      resetsAt: NOW - 1_000,
      reading: false
    })
    expect(await recover('startup')).toBe(false)
    await recover('periodic')
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(
      { callerKey: 'pegolotti-usage-limit-retry:s1' },
      expect.objectContaining({
        envelope: expect.objectContaining({ sessionId: 's1', expectedRuntimeFence: 3 }),
        usageLimitContinuationOfTurnItemId: 'turn-1'
      })
    )
  })

  it('moves owed work the host continues at a far reset to the backup account', async () => {
    const { recover, switchAccount, send } = setup(100, 8, { hostState: 'scheduled' })
    expect(await recover('turn-failed')).toBe(true)
    expect(switchAccount).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
  })

  it('never continues owed work the person cancelled once the host can no longer schedule it', async () => {
    const { recover, send } = setup(100, undefined, {
      resetsAt: NOW - 2 * 24 * 60 * 60_000,
      reading: false,
      cancelled: true
    })
    expect(await recover('startup')).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('neither holds nor switches accounts for owed work the host gave up on', async () => {
    const { recover, switchAccount, send } = setup(100, 8, { hostState: 'failed' })
    expect(await recover('turn-failed')).toBe(false)
    expect(switchAccount).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('waits half an hour before retrying owed work whose limit gave no reset', async () => {
    const early = setup(100, undefined, { reading: false, now: NOW + 20 * 60_000 })
    expect(await early.recover('periodic')).toBe(true)
    expect(early.send).not.toHaveBeenCalled()
    const late = setup(100, undefined, { reading: false, now: NOW + 30 * 60_000 })
    expect(await late.recover('periodic')).toBe(false)
    expect(late.send).toHaveBeenCalledTimes(1)
  })
})
