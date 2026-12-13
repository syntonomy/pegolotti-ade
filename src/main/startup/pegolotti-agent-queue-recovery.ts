import { rateLimitSpentUntil } from '../../shared/agent-usage/rate-limits/rate-limit-spent-windows'
import type { ProviderRateLimits } from '../../shared/agent-usage/rate-limits/rate-limit-types'
import { isAgentSessionAiSharingFailureKind } from '../../shared/agent-session/failures/agent-session-sharing-failure'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { HostUsageLimitCut } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import type { DerivedQueuePause } from '../native-chat/agent-session-journal/queued-messages/queued-message-pause'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { PegolottiSpentQuota } from './pegolotti-ai-account-fallback'

export type PegolottiQueueRecoveryTrigger =
  | 'startup'
  | 'sharing'
  | 'accounts'
  | 'turn-failed'
  | 'periodic'

type RecoveryJournal = {
  queuedMessages: { pauses(): Promise<readonly DerivedQueuePause[]> }
  reads: {
    usageLimitCut(): Promise<HostUsageLimitCut | null>
    statusState(): Promise<{ turnFailure?: { kind: string } }>
  }
}

export type PegolottiQueueRecoveryHost = {
  deps: { store: { getRecord(id: string): { lease: { runtimeFence: number } } | null } }
  conversation(id: string): Promise<{ journal: RecoveryJournal }>
  usageLimitContinue: Pick<StructuredAgentSessionHost['usageLimitContinue'], 'readState'>
  queuedMessagesResume(
    ...args: Parameters<StructuredAgentSessionHost['queuedMessagesResume']>
  ): Promise<{ ok: boolean; value?: { resumed: boolean } }>
}

export type PegolottiQueueRecoveryPorts = {
  host: () => PegolottiQueueRecoveryHost | null
  sessionIds: () => Promise<readonly string[]>
  /** The polled usage of the account the chat would launch on now. */
  accountReading: (sessionId: string) => Promise<ProviderRateLimits | null>
  sharingAllowed: (sessionId: string) => Promise<boolean>
  /** The account the chat last launched on; null is this computer's sign-in, undefined unknown. */
  launchedAccountId?: (sessionId: string) => string | null | undefined
  /** Moves to another account of the owner when these queues wait on a spent quota. */
  switchAccount?: (spent: readonly PegolottiSpentQuota[]) => Promise<boolean>
  now: () => number
  log: (message: string, fields: Record<string, unknown>) => void
}

type LiftedCause = 'quota' | 'sharing'

/** Lifts a Pegolotti agent's failed-turn queue pause once the quota or sharing that failed it is back. */
export function createPegolottiAgentQueueRecovery(ports: PegolottiQueueRecoveryPorts) {
  const attempted = new Set<string>()

  const quotaBack = async (sessionId: string, cut: HostUsageLimitCut): Promise<boolean> => {
    const reading = await ports.accountReading(sessionId)
    if (
      reading?.status === 'ok' &&
      reading.usageMetadata?.source !== 'live-session' &&
      reading.updatedAt >= (cut.turnEndedAt ?? 0)
    ) {
      return rateLimitSpentUntil(reading) === undefined
    }
    return cut.resetsAt !== undefined && ports.now() >= cut.resetsAt
  }

  const liftedCause = async (
    host: PegolottiQueueRecoveryHost,
    sessionId: string,
    journal: RecoveryJournal,
    spent: PegolottiSpentQuota[]
  ): Promise<LiftedCause | null> => {
    const cut = await journal.reads.usageLimitCut()
    if (cut) {
      // Orca's own usage-limit continue already answers this cut, and follows an account switch.
      if (
        host.usageLimitContinue.readState(sessionId, cut)?.state !== 'scheduled' &&
        (await quotaBack(sessionId, cut))
      ) {
        return 'quota'
      }
      spent.push({
        sessionId,
        resetsAt: cut.resetsAt,
        turnEndedAt: cut.turnEndedAt,
        accountId: ports.launchedAccountId?.(sessionId)
      })
      return null
    }
    const kind = (await journal.reads.statusState()).turnFailure?.kind
    return isAgentSessionAiSharingFailureKind(kind) && (await ports.sharingAllowed(sessionId))
      ? 'sharing'
      : null
  }

  const recover = async (
    host: PegolottiQueueRecoveryHost,
    sessionId: string,
    trigger: PegolottiQueueRecoveryTrigger,
    spent: PegolottiSpentQuota[]
  ): Promise<boolean> => {
    const fence = host.deps.store.getRecord(sessionId)?.lease.runtimeFence
    if (fence === undefined) {
      return false
    }
    const { journal } = await host.conversation(sessionId)
    const failed = (await journal.queuedMessages.pauses()).find(
      (pause) => pause.reason === 'failed'
    )
    const key = JSON.stringify([trigger, sessionId, failed?.since?.sequence ?? 0])
    if (!failed || attempted.has(key)) {
      return false
    }
    const cause = await liftedCause(host, sessionId, journal, spent)
    if (!cause) {
      return true
    }
    attempted.add(key)
    const result = await host.queuedMessagesResume(
      { callerKey: `pegolotti-queue-recovery:${sessionId}` },
      {
        envelope: {
          sessionId,
          clientOperationId: mintAgentSessionOperationId(ports.now()),
          expectedRuntimeFence: fence,
          payloadFingerprint: structuredAgentSessionPayloadFingerprint({
            method: 'agentSession.queuedMessagesResume',
            sessionId,
            fields: {}
          })
        }
      }
    )
    ports.log('[pegolotti] Reprise automatique de la file d’un agent.', {
      sessionId,
      cause,
      trigger,
      resumed: result.ok && result.value?.resumed === true
    })
    return false
  }

  const pass = async (
    trigger: PegolottiQueueRecoveryTrigger
  ): Promise<{ held: boolean; spent: PegolottiSpentQuota[] }> => {
    const host = ports.host()
    const spent: PegolottiSpentQuota[] = []
    if (!host) {
      return { held: false, spent }
    }
    let held = false
    for (const sessionId of await ports.sessionIds()) {
      try {
        held = (await recover(host, sessionId, trigger, spent)) || held
      } catch (error) {
        ports.log('[pegolotti] Reprise de file impossible.', { sessionId, trigger, error })
      }
    }
    return { held, spent }
  }

  /** Resolves true while a failed queue still waits for its quota or sharing to come back. */
  return async (trigger: PegolottiQueueRecoveryTrigger): Promise<boolean> => {
    const first = await pass(trigger)
    if (!first.spent[0] || !ports.switchAccount) {
      return first.held
    }
    let switched = false
    try {
      switched = await ports.switchAccount(first.spent)
    } catch (error) {
      ports.log('[pegolotti] Bascule de compte IA impossible.', { trigger, error })
    }
    return switched ? (await pass('accounts')).held : first.held
  }
}
