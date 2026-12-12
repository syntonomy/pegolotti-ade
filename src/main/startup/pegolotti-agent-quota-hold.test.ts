import { describe, expect, it } from 'vitest'
import type { DerivedQueuePause } from '../native-chat/agent-session-journal/queued-messages/queued-message-pause'
import {
  readPegolottiAgentQuotaHold,
  type PegolottiAgentQuotaHoldHost
} from './pegolotti-agent-quota-hold'

const RESETS_AT = Date.parse('2026-12-13T16:57:00Z')

function host(pauses: DerivedQueuePause[]): PegolottiAgentQuotaHoldHost {
  return {
    deps: { store: { getConversation: () => ({}) } },
    conversation: async () => ({
      journal: {
        queuedMessages: { pauses: async () => pauses },
        reads: {
          usageLimitCut: async () => ({ turnItemId: 'turn-1', resetsAt: RESETS_AT, chain: 0 })
        }
      }
    })
  }
}

describe('readPegolottiAgentQuotaHold', () => {
  it('holds new work until the reset while the usage-limit failure still pauses the queue', async () => {
    const failed = host([{ reason: 'failed', since: { epoch: 'e1', sequence: 41 } }])
    await expect(readPegolottiAgentQuotaHold(failed, 's1')).resolves.toEqual({
      resetsAt: RESETS_AT
    })
  })

  it('lets work through once the queue was resumed', async () => {
    await expect(readPegolottiAgentQuotaHold(host([]), 's1')).resolves.toBeNull()
  })
})
