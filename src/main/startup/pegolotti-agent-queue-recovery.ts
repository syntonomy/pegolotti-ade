import { randomUUID } from 'node:crypto'
import { rateLimitSpentUntil } from '../../shared/agent-usage/rate-limits/rate-limit-spent-windows'
import type { ProviderRateLimits } from '../../shared/agent-usage/rate-limits/rate-limit-types'
import { isAgentSessionAiSharingFailureKind } from '../../shared/agent-session/failures/agent-session-sharing-failure'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { structuredAgentSessionMessageSendMutation } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { NATIVE_CHAT_USAGE_LIMIT_CONTINUE_MESSAGE } from '../../shared/native-chat/transcript/continuation/native-chat-usage-limit-cut'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import {
  USAGE_LIMIT_CONTINUE_CHAIN_LIMIT,
  usageLimitContinueMessageId,
  usageLimitContinueTag,
  type HostUsageLimitCut
} from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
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
  deps: {
    store: {
      getRecord(id: string): {
        lease: { runtimeFence: number }
        usageLimitContinueCancel?: { turnItemId: string }
      } | null
    }
  }
  conversation(id: string): Promise<{ journal: RecoveryJournal }>
  usageLimitContinue: Pick<StructuredAgentSessionHost['usageLimitContinue'], 'readState'>
  queuedMessagesResume(
    ...args: Parameters<StructuredAgentSessionHost['queuedMessagesResume']>
  ): Promise<{ ok: boolean; value?: { resumed: boolean } }>
  send(...args: Parameters<StructuredAgentSessionHost['send']>): Promise<{ ok: boolean }>
}

export type PegolottiQueueRecoveryPorts = {
  host: () => PegolottiQueueRecoveryHost | null
  sessionIds: () => Promise<readonly string[]>
  /** Whether a pass visits this chat now: one `sessionIds` would leave out is never retried. */
  visits?: (sessionId: string) => boolean
  /** Republishes a chat's status, which a refused retry leaves unchanged in the journal. */
  publishStatus?: (sessionId: string) => void
  /** The polled usage of the account the chat would launch on now. */
  accountReading: (sessionId: string) => Promise<ProviderRateLimits | null>
  sharingAllowed: (sessionId: string) => Promise<boolean>
  /** Whether the chat still owes delegated work, which a usage limit must not strand. */
  owesWork?: (sessionId: string) => boolean
  /** The account the chat last launched on; null is this computer's sign-in, undefined unknown. */
  launchedAccountId?: (sessionId: string) => string | null | undefined
  /** Moves to another account of the owner when these queues wait on a spent quota. */
  switchAccount?: (spent: readonly PegolottiSpentQuota[]) => Promise<boolean>
  now: () => number
  log: (message: string, fields: Record<string, unknown>) => void
}

type LiftedCause = 'quota' | 'sharing'

/** With no reset to wait for, owed work retries after this, doubling per retry up to the cap. */
const UNKNOWN_RESET_RETRY_MS = 30 * 60_000
const UNKNOWN_RESET_RETRY_MAX_MS = 6 * 60 * 60_000

/** Lifts a Pegolotti agent's failed-turn queue pause once the quota or sharing that failed it is back,
 *  and continues owed work a usage limit cut when the host's own continue cannot schedule it. */
export function createPegolottiAgentQueueRecovery(ports: PegolottiQueueRecoveryPorts) {
  const attempted = new Set<string>()
  // The cut each chat was last continued for, the retries spent and when the last one went out;
  // a restart reads the chain again.
  const continued = new Map<string, { turnItemId: string | null; tries: number; at: number }>()

  const triesOf = (sessionId: string, cut: HostUsageLimitCut): number =>
    Math.max(cut.chain, continued.get(sessionId)?.tries ?? 0)

  // The person's Cancel outlives the host's schedule: an overdue cut is not continued against it.
  const cancelled = (host: PegolottiQueueRecoveryHost, sessionId: string, cut: HostUsageLimitCut) =>
    host.deps.store.getRecord(sessionId)?.usageLimitContinueCancel?.turnItemId === cut.turnItemId

  const quotaBack = async (
    sessionId: string,
    cut: HostUsageLimitCut,
    unknownResetAt?: number
  ): Promise<boolean> => {
    const reading = await ports.accountReading(sessionId)
    if (
      reading?.status === 'ok' &&
      reading.usageMetadata?.source !== 'live-session' &&
      reading.updatedAt >= (cut.turnEndedAt ?? 0)
    ) {
      return rateLimitSpentUntil(reading) === undefined
    }
    const resetsAt = cut.resetsAt ?? unknownResetAt
    return resetsAt !== undefined && ports.now() >= resetsAt
  }

  const spentQuota = (sessionId: string, cut: HostUsageLimitCut): PegolottiSpentQuota => ({
    sessionId,
    resetsAt: cut.resetsAt,
    turnEndedAt: cut.turnEndedAt,
    accountId: ports.launchedAccountId?.(sessionId)
  })

  /** Resolves true while owed work still waits for its quota or a refused retry. */
  const continueOwedWork = async (
    host: PegolottiQueueRecoveryHost,
    sessionId: string,
    fence: number,
    journal: RecoveryJournal,
    spent: PegolottiSpentQuota[]
  ): Promise<boolean> => {
    const cut = ports.owesWork?.(sessionId) ? await journal.reads.usageLimitCut() : null
    if (!cut) {
      continued.delete(sessionId)
      return false
    }
    if (cancelled(host, sessionId, cut)) {
      return false
    }
    // The host continues a scheduled cut; another account can still free the work sooner. Off
    // waits for the chat to open or its workspace to wake; failed is never sent again.
    const hostState = host.usageLimitContinue.readState(sessionId, cut)?.state
    if (hostState === 'scheduled') {
      spent.push(spentQuota(sessionId, cut))
      return true
    }
    if (hostState !== undefined) {
      return hostState === 'off'
    }
    const last = continued.get(sessionId)
    const tries = triesOf(sessionId, cut)
    if (last?.turnItemId === cut.turnItemId || tries >= USAGE_LIMIT_CONTINUE_CHAIN_LIMIT) {
      return false
    }
    const backoff = Math.min(UNKNOWN_RESET_RETRY_MS * 2 ** tries, UNKNOWN_RESET_RETRY_MAX_MS)
    // Backs off from the last attempt, refused sends included, or from the cut for the first.
    if (last && ports.now() < last.at + backoff) {
      return true
    }
    const since = Math.max(last?.at ?? 0, cut.turnEndedAt ?? 0)
    if (!(await quotaBack(sessionId, cut, since + backoff))) {
      spent.push(spentQuota(sessionId, cut))
      return true
    }
    const at = ports.now()
    continued.set(sessionId, { turnItemId: cut.turnItemId, tries: tries + 1, at })
    const result = await host.send(
      { callerKey: `pegolotti-usage-limit-retry:${sessionId}` },
      structuredAgentSessionMessageSendMutation({
        sessionId,
        clientOperationId: usageLimitContinueMessageId(
          at,
          usageLimitContinueTag(cut),
          randomUUID().replaceAll('-', '').slice(0, 16)
        ),
        expectedRuntimeFence: fence,
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: NATIVE_CHAT_USAGE_LIMIT_CONTINUE_MESSAGE }]
        },
        usageLimitContinuationOfTurnItemId: cut.turnItemId
      })
    )
    if (!result.ok) {
      // A refused send changed nothing: a later pass tries again, within the same bound.
      continued.set(sessionId, { turnItemId: null, tries: tries + 1, at })
      ports.publishStatus?.(sessionId)
    }
    ports.log('[pegolotti] Reprise automatique d’un travail arrêté par une limite IA.', {
      sessionId,
      tries: tries + 1,
      sent: result.ok
    })
    return !result.ok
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
      spent.push(spentQuota(sessionId, cut))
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
    // A usage-limit cut always leaves a failed pause; owed work needs its own continue, not a resume.
    if (!failed || (ports.owesWork?.(sessionId) && (await journal.reads.usageLimitCut()))) {
      return continueOwedWork(host, sessionId, fence, journal, spent)
    }
    const key = JSON.stringify([trigger, sessionId, failed.since?.sequence ?? 0])
    if (attempted.has(key)) {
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
  const recoverAll = async (trigger: PegolottiQueueRecoveryTrigger): Promise<boolean> => {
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

  /** Whether owed work a host cannot schedule still gets its own retry, or spent them all. */
  const retryState = (
    sessionId: string,
    cut: HostUsageLimitCut
  ): 'retrying' | 'abandoned' | undefined => {
    const host = ports.host()
    if (
      !host ||
      !ports.owesWork?.(sessionId) ||
      ports.visits?.(sessionId) === false ||
      cancelled(host, sessionId, cut)
    ) {
      return undefined
    }
    return triesOf(sessionId, cut) >= USAGE_LIMIT_CONTINUE_CHAIN_LIMIT ? 'abandoned' : 'retrying'
  }

  return Object.assign(recoverAll, { retryState })
}
