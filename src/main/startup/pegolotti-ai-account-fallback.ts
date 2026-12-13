import { rateLimitSpentUntil } from '../../shared/agent-usage/rate-limits/rate-limit-spent-windows'
import type { ProviderRateLimits } from '../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  pegolottiCodexAccountOrder,
  type PegolottiAiAccountPlan
} from '../../shared/pegolotti-ai-account-plan'

const UNKNOWN_RESET_HOLD_MS = 60 * 60_000

export type PegolottiAiAccountAuthorization = 'allowed' | 'refused' | 'unavailable'

export type PegolottiSpentQuota = {
  sessionId: string
  resetsAt?: number
  turnEndedAt?: number
  /** The account the chat launched on when cut: null is this computer's sign-in, undefined unknown. */
  accountId?: string | null
}

/** The next account of the owner's plan with room: a saved account needs a fresh reading without
 *  a spent window; the computer's own sign-in, never read while inactive, is tried only when allowed
 *  and unless a cut recorded it spent (that record is lost on restart, so the next cut decides). */
export function nextPegolottiCodexAccount(input: {
  plan: PegolottiAiAccountPlan
  activeAccountId: string | null
  readings: ReadonlyMap<string, ProviderRateLimits | null>
  spentUntil: ReadonlyMap<string | null, number>
  computerSignIn: boolean
  now: number
}): string | null | undefined {
  return pegolottiCodexAccountOrder(input.plan).find((accountId) => {
    if (accountId === input.activeAccountId) {
      return false
    }
    const spent = input.spentUntil.get(accountId)
    if (spent !== undefined && spent > input.now) {
      return false
    }
    if (accountId === null) {
      return input.computerSignIn
    }
    const reading = input.readings.get(accountId)
    return reading?.status === 'ok' && rateLimitSpentUntil(reading) === undefined
  })
}

export type PegolottiAiAccountFallbackPorts = {
  plan: () => PegolottiAiAccountPlan | null
  activeAccountId: () => string | null
  /** Whether this computer's own sign-in (the owner's personal Codex) may run Pegolotti's agents. */
  computerSignIn: () => boolean
  /** Fresh readings of the saved accounts not selected now. */
  readings: () => Promise<ReadonlyMap<string, ProviderRateLimits | null>>
  select: (accountId: string | null) => Promise<void>
  /** Extends the plan's sharing permission to the destination the chat now launches on;
   *  'unavailable' when it could not be resolved now, so a later pass may try again. */
  authorize: (sessionId: string) => Promise<PegolottiAiAccountAuthorization>
  now: () => number
  log: (message: string, fields: Record<string, unknown>) => void
}

let switching: Promise<unknown> | null = null

/** Settles once an automatic switch has its sharing permission, so setup never reads it halfway. */
export async function settledPegolottiAiAccountSwitch(): Promise<void> {
  await switching?.catch(() => undefined)
}

/** Moves Pegolotti's agents to the owner's backup AI account when the selected one is spent. */
export function createPegolottiAiAccountFallback(ports: PegolottiAiAccountFallbackPorts) {
  const spentUntil = new Map<string | null, number>()
  let switchedAt = 0

  const attempt = async (spent: readonly PegolottiSpentQuota[]): Promise<boolean> => {
    const plan = ports.plan()
    const active = ports.activeAccountId()
    if (!plan || !pegolottiCodexAccountOrder(plan).includes(active)) {
      return false
    }
    const now = ports.now()
    const spend = (accountId: string | null, quotas: readonly PegolottiSpentQuota[]): void => {
      const resets = quotas.map((quota) => quota.resetsAt ?? now + UNKNOWN_RESET_HOLD_MS)
      spentUntil.set(accountId, Math.max(spentUntil.get(accountId) ?? 0, ...resets))
    }
    // A cut names the account it hit; an unattributed one before the last switch hit the one it left.
    const fresh = spent.filter((quota) =>
      quota.accountId === undefined
        ? (quota.turnEndedAt ?? 0) > switchedAt
        : quota.accountId === active
    )
    for (const quota of spent) {
      if (quota.accountId !== undefined && quota.accountId !== active) {
        spend(quota.accountId, [quota])
      }
    }
    if (!fresh[0]) {
      return false
    }
    spend(active, fresh)
    const next = nextPegolottiCodexAccount({
      plan,
      activeAccountId: active,
      readings: await ports.readings(),
      spentUntil,
      computerSignIn: ports.computerSignIn(),
      now
    })
    if (next === undefined) {
      return false
    }
    const previousSwitchedAt = switchedAt
    await ports.select(next)
    switchedAt = now
    let authorization: PegolottiAiAccountAuthorization = 'unavailable'
    try {
      authorization = await ports.authorize(fresh[0].sessionId)
    } finally {
      if (authorization !== 'allowed') {
        if (authorization === 'refused') {
          // Another provider or a refused destination: the owner's permission does not cover it.
          spentUntil.set(next, Number.POSITIVE_INFINITY)
        } else {
          switchedAt = previousSwitchedAt
        }
        await ports.select(active)
        ports.log('[pegolotti] Compte IA de secours non couvert par l’autorisation.', {
          accountId: next,
          authorization
        })
      }
    }
    if (authorization !== 'allowed') {
      return false
    }
    ports.log('[pegolotti] Bascule automatique vers un autre compte IA.', {
      from: active,
      to: next
    })
    return true
  }

  return (spent: readonly PegolottiSpentQuota[]): Promise<boolean> => {
    const run = (switching ?? Promise.resolve()).then(() => attempt(spent))
    switching = run
    void run
      .finally(() => {
        if (switching === run) {
          switching = null
        }
      })
      .catch(() => undefined)
    return run
  }
}
