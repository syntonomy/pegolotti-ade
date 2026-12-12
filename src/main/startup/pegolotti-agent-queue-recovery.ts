import { rateLimitSpentUntil } from '../../shared/agent-usage/rate-limits/rate-limit-spent-windows'
import type { ProviderRateLimits } from '../../shared/agent-usage/rate-limits/rate-limit-types'
import { isAgentSessionAiSharingFailureKind } from '../../shared/agent-session/failures/agent-session-sharing-failure'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { HostUsageLimitCut } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import type { DerivedQueuePause } from '../native-chat/agent-session-journal/queued-messages/queued-message-pause'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'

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
    journal: RecoveryJournal
  ): Promise<LiftedCause | null> => {
    const cut = await journal.reads.usageLimitCut()
    if (cut) {
      // Orca's own usage-limit continue already answers this cut.
      if (host.usageLimitContinue.readState(sessionId, cut)?.state === 'scheduled') {
        return null
      }
      return (await quotaBack(sessionId, cut)) ? 'quota' : null
    }
    const kind = (await journal.reads.statusState()).turnFailure?.kind
    return isAgentSessionAiSharingFailureKind(kind) && (await ports.sharingAllowed(sessionId))
      ? 'sharing'
      : null
  }

  const recover = async (
    host: PegolottiQueueRecoveryHost,
    sessionId: string,
    trigger: PegolottiQueueRecoveryTrigger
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
    const cause = await liftedCause(host, sessionId, journal)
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

  /** Resolves true while a failed queue still waits for its quota or sharing to come back. */
  return async (trigger: PegolottiQueueRecoveryTrigger): Promise<boolean> => {
    const host = ports.host()
    if (!host) {
      return false
    }
    let held = false
    for (const sessionId of await ports.sessionIds()) {
      try {
        held = (await recover(host, sessionId, trigger)) || held
      } catch (error) {
        ports.log('[pegolotti] Reprise de file impossible.', { sessionId, trigger, error })
      }
    }
    return held
  }
}
