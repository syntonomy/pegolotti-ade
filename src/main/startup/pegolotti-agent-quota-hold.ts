import { rateLimitSpentUntil } from '../../shared/agent-usage/rate-limits/rate-limit-spent-windows'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentSessionHostDeps } from '../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import { sameAccountHome } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-account-hold'
import type { HostUsageLimitCut } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import type { DerivedQueuePause } from '../native-chat/agent-session-journal/queued-messages/queued-message-pause'

export type PegolottiAgentQuotaHoldHost = {
  deps: Pick<StructuredAgentSessionHostDeps, 'launchAccountHome' | 'usageLimitAutoContinue'> & {
    store: {
      getConversation(id: string): unknown
      getRecord(id: string): AgentSessionRecord | null
    }
  }
  conversation(id: string): Promise<{
    journal: {
      queuedMessages: { pauses(): Promise<readonly DerivedQueuePause[]> }
      reads: { usageLimitCut(): Promise<HostUsageLimitCut | null> }
    }
  }>
}

type Hold = { resetsAt: number | null }

/** A Pegolotti agent's last failed turn hit an AI usage limit that still binds its next launch:
 *  the reset is ahead and the next launch bills the account that hit it, or the polled reading of
 *  that launch's account still shows it spent. An accepted turn or a Resume lifts the pause. */
export async function readPegolottiAgentQuotaHold(
  host: PegolottiAgentQuotaHoldHost,
  sessionId: string | null | undefined,
  now = Date.now()
): Promise<Hold | null> {
  if (!sessionId || !host.deps.store.getConversation(sessionId)) {
    return null
  }
  const { journal } = await host.conversation(sessionId)
  const [cut, pauses] = await Promise.all([
    journal.reads.usageLimitCut(),
    journal.queuedMessages.pauses()
  ])
  if (!cut || !pauses.some((pause) => pause.reason === 'failed')) {
    return null
  }
  const next = await nextLaunch(host, sessionId, cut).catch(() => null)
  if (next?.spent !== undefined && (next.spent === null || next.spent > now)) {
    return { resetsAt: next.spent }
  }
  if (next?.room) {
    return null
  }
  const launched = host.deps.store.getRecord(sessionId)?.launchedAccount
  const hit = launched && launched.fence === cut.fence ? launched.accountHome : null
  // Unknown on either side keeps the hold: only a proven other account frees the agent.
  const moved = hit && next?.home && !sameAccountHome(next.home, hit)
  if (moved || (cut.resetsAt !== undefined && cut.resetsAt <= now)) {
    return null
  }
  return { resetsAt: cut.resetsAt ?? null }
}

/** The account the chat's next launch bills, and what its polled reading shows: spent until a
 *  reset (null: unknown), or room read since the cut. */
async function nextLaunch(
  host: PegolottiAgentQuotaHoldHost,
  sessionId: string,
  cut: HostUsageLimitCut
) {
  const record = host.deps.store.getRecord(sessionId)
  // WSL launches resolve their account inside the distro; this host cannot attribute them.
  if (!record || record.location.wslDistro !== null) {
    return null
  }
  const home = (await host.deps.launchAccountHome?.(record)) ?? record.accountHome
  const usage = home && host.deps.usageLimitAutoContinue?.accountUsage
  const reading = usage ? (await usage(record.provider, home))?.account?.read() : null
  const polled = reading?.status === 'ok' && reading.usageMetadata?.source !== 'live-session'
  const spent = polled ? rateLimitSpentUntil(reading) : undefined
  const room = polled && spent === undefined && reading.updatedAt >= (cut.turnEndedAt ?? Infinity)
  return { home, spent, room }
}
