// Chats a product continues after a usage limit whatever the person's setting says.
import type { AgentSessionStatusSummary } from '../../../../shared/agent-session/agent-session-wire'
import type { HostUsageLimitCut } from '../../../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'

export type UsageLimitProductContinue = {
  owns: (sessionId: string) => boolean
  /** The product's own retry of a cut the host cannot schedule; undefined when it owns none. */
  retry?: (
    sessionId: string,
    cut: HostUsageLimitCut
  ) => AgentSessionStatusSummary['usageLimitRetry']
}

let owner: UsageLimitProductContinue | null = null

/** Registered by the product that owns delegated agent work; null removes it. */
export function setUsageLimitProductContinue(next: UsageLimitProductContinue | null): void {
  owner = next
}

export function usageLimitProductContinues(sessionId: string): boolean {
  try {
    return owner?.owns(sessionId) === true
  } catch {
    return false
  }
}

export function usageLimitProductRetry(
  sessionId: string,
  cut: HostUsageLimitCut
): AgentSessionStatusSummary['usageLimitRetry'] {
  try {
    return owner?.retry?.(sessionId, cut)
  } catch {
    return undefined
  }
}
