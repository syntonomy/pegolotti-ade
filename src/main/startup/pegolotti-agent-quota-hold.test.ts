import { describe, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { DerivedQueuePause } from '../native-chat/agent-session-journal/queued-messages/queued-message-pause'
import {
  readPegolottiAgentQuotaHold,
  type PegolottiAgentQuotaHoldHost
} from './pegolotti-agent-quota-hold'

const RESETS_AT = Date.parse('2026-12-19T04:02:00Z')
const BEFORE_RESET = Date.parse('2026-12-13T21:51:00Z')
const FAILED: DerivedQueuePause[] = [{ reason: 'failed', since: { epoch: 'e1', sequence: 7 } }]
const OLD_HOME = { variable: 'CODEX_HOME', path: '/accounts/old' }

function host(
  pauses: DerivedQueuePause[],
  nextHome: { variable: string; path: string } = OLD_HOME
): PegolottiAgentQuotaHoldHost {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hold only reads these record fields
  const record = {
    provider: 'codex',
    location: { wslDistro: null },
    accountHome: OLD_HOME,
    launchedAccount: { fence: 2, accountHome: OLD_HOME }
  } as unknown as AgentSessionRecord
  return {
    deps: {
      store: { getConversation: () => ({}), getRecord: () => record },
      launchAccountHome: async () => nextHome
    },
    conversation: async () => ({
      journal: {
        queuedMessages: { pauses: async () => pauses },
        reads: {
          usageLimitCut: async () => ({
            turnItemId: 'turn-1',
            resetsAt: RESETS_AT,
            chain: 0,
            fence: 2
          })
        }
      }
    })
  }
}

describe('readPegolottiAgentQuotaHold', () => {
  it('holds new work until the reset while the account that hit the limit runs next', async () => {
    await expect(readPegolottiAgentQuotaHold(host(FAILED), 's1', BEFORE_RESET)).resolves.toEqual({
      resetsAt: RESETS_AT
    })
  })

  it('lets work through once the queue was resumed', async () => {
    await expect(readPegolottiAgentQuotaHold(host([]), 's1', BEFORE_RESET)).resolves.toBeNull()
  })

  it('lets work through once the reset has passed', async () => {
    await expect(readPegolottiAgentQuotaHold(host(FAILED), 's1', RESETS_AT + 1)).resolves.toBeNull()
  })

  it('lets work through when the next launch uses another account', async () => {
    const moved = host(FAILED, { variable: 'CODEX_HOME', path: '/Users/owner/.codex' })
    await expect(readPegolottiAgentQuotaHold(moved, 's1', BEFORE_RESET)).resolves.toBeNull()
  })
})
