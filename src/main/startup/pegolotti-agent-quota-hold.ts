import type { HostUsageLimitCut } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import type { DerivedQueuePause } from '../native-chat/agent-session-journal/queued-messages/queued-message-pause'

export type PegolottiAgentQuotaHoldHost = {
  deps: { store: { getConversation(id: string): unknown } }
  conversation(id: string): Promise<{
    journal: {
      queuedMessages: { pauses(): Promise<readonly DerivedQueuePause[]> }
      reads: { usageLimitCut(): Promise<HostUsageLimitCut | null> }
    }
  }>
}

/** A Pegolotti agent's last turn hit its AI usage limit and its queue is still held by it;
 *  the queue recovery lifts the hold once the quota or another account is back. */
export async function readPegolottiAgentQuotaHold(
  host: PegolottiAgentQuotaHoldHost,
  sessionId: string | null | undefined
): Promise<{ resetsAt: number | null } | null> {
  if (!sessionId || !host.deps.store.getConversation(sessionId)) {
    return null
  }
  const { journal } = await host.conversation(sessionId)
  const [cut, pauses] = await Promise.all([
    journal.reads.usageLimitCut(),
    journal.queuedMessages.pauses()
  ])
  return cut && pauses.some((pause) => pause.reason === 'failed')
    ? { resetsAt: cut.resetsAt ?? null }
    : null
}
