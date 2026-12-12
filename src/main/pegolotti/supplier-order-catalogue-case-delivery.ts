import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem,
  AgentJournalTurnLifecycle
} from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  agentSessionSendBodyFingerprint,
  structuredAgentSessionMessageSendMutation
} from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { structuredAgentSessionSendTurn } from '../../shared/structured-agent-session-send-turn'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { SupplierOrderCatalogueCaseRef } from './supplier-order-catalogue-cases'

export type SupplierOrderCatalogueReviewSession = {
  botId: string
  workspaceId: string
  sessionId: string
}

export type SupplierOrderCatalogueCaseDelivery = SupplierOrderCatalogueReviewSession & {
  ref: SupplierOrderCatalogueCaseRef
  callerKey: string
  operationId: string
  retryOf?: string
  fingerprint: string
  body: AgentJournalMessageItem
}

export type SupplierOrderCatalogueRetryProof = {
  turnItemId: string
  turnId: string
  fence: number
  completedAt: number
  publicationCallIds: readonly string[]
  legacyExistingProposalCallIds?: readonly string[]
}

export type SupplierOrderCatalogueCaseDeliveryObservation =
  | { kind: 'unobserved' | 'queued' | 'pending' | 'rejected' | 'authority-changed' }
  | {
      kind: 'turn'
      turnItemId: string
      clientMessageId: string
      fence: number
      turn: AgentJournalTurnLifecycle
      retryProof?: SupplierOrderCatalogueRetryProof
    }
  | {
      kind: 'uncertain'
      reason: 'unread' | 'shared-turn' | 'payload-changed' | 'unattributed' | 'host-refused'
    }

type NativeJournal = Awaited<ReturnType<StructuredAgentSessionHost['journalReads']>>
export type SupplierOrderCatalogueDeliveryHost = Pick<
  StructuredAgentSessionHost,
  'history' | 'send'
> & {
  journalReads(sessionId: string): Promise<Pick<NativeJournal, 'operationWindow' | 'operationSent'>>
}

function publicationCalls(
  items: readonly AgentJournalRenderItem[],
  turnItemId: string
): { publicationCallIds: string[]; legacyExistingProposalCallIds: string[] } | null {
  const calls = new Set<string>()
  const legacyExistingProposalCallIds: string[] = []
  for (const { body, turnScope } of items) {
    if (body.kind !== 'tool-call') {
      continue
    }
    const tool = body.mcpIdentity?.tool ?? body.name
    if (!/(?:^|[/:_])(?:conclure_examen_commande|proposer_rapprochement_produit)$/u.test(tool)) {
      continue
    }
    if (turnScope?.kind === 'turn' && turnScope.turnItemId !== turnItemId) {
      continue
    }
    if (
      turnScope?.kind !== 'turn' ||
      body.mcpIdentity ||
      body.name !== 'conclure_examen_commande' ||
      body.state !== 'failed' ||
      body.endedAs !== undefined ||
      !body.callId ||
      calls.has(body.callId)
    ) {
      return null
    }
    calls.add(body.callId)
    // The legacy guard refused before publication without recording its refusal in SQLite.
    if (
      body.output?.byteLength === 73 &&
      body.output.digest === 'eb68c808cf6ccb3c0a387067b126f998bff8ac438ff867e90ab4fb324c169bf6'
    ) {
      legacyExistingProposalCallIds.push(body.callId)
    }
  }
  return { publicationCallIds: [...calls], legacyExistingProposalCallIds }
}

export async function observeSupplierOrderCatalogueCaseDelivery(
  host: Pick<SupplierOrderCatalogueDeliveryHost, 'history' | 'journalReads'>,
  delivery: SupplierOrderCatalogueCaseDelivery,
  proveRetry = false
): Promise<SupplierOrderCatalogueCaseDeliveryObservation> {
  try {
    const { sessionId, operationId, fingerprint } = delivery
    const history = await host.history({ sessionId, direction: 'tail' })
    const queued = history.ok
      ? history.page.queuedMessages?.find((item) => item.messageId === operationId)
      : undefined
    const journal = await host.journalReads(sessionId)
    const { snapshot } = await journal.operationWindow({
      operationIds: [operationId],
      ...(proveRetry && { withoutToolOutput: true })
    })
    if (snapshot.sessionId !== sessionId) {
      return { kind: 'uncertain', reason: 'unread' }
    }
    const submission =
      snapshot.submissions.find((item) => item.clientMessageId === operationId) ??
      snapshot.submissions.findLast((item) => item.queuedMessageId === operationId)
    if (submission && submission.payloadFingerprint !== fingerprint) {
      return { kind: 'uncertain', reason: 'payload-changed' }
    }
    const sent = structuredAgentSessionSendTurn(snapshot, {
      clientMessageId: operationId,
      fingerprint
    })
    if (sent.kind === 'turn' && submission) {
      const { turn, itemId } = sent
      const calls = proveRetry ? publicationCalls(snapshot.items, itemId) : null
      // An exit interrupts without a verdict, sometimes without an end time; a person's Stop is a cancellation.
      const interrupted = turn.state === 'interrupted' && turn.outcome === undefined
      const completedAt =
        typeof turn.completedAt === 'number' &&
        Number.isSafeInteger(turn.completedAt) &&
        turn.completedAt > 0
          ? turn.completedAt
          : interrupted
            ? Date.now()
            : undefined
      const retryProof =
        proveRetry &&
        ((turn.state === 'completed' &&
          (turn.outcome === 'success' || turn.outcome === 'failure')) ||
          interrupted) &&
        completedAt !== undefined &&
        calls !== null
          ? {
              turnItemId: itemId,
              turnId: turn.turnId,
              fence: submission.fence,
              completedAt,
              publicationCallIds: calls.publicationCallIds,
              ...(calls.legacyExistingProposalCallIds.length > 0 && {
                legacyExistingProposalCallIds: calls.legacyExistingProposalCallIds
              })
            }
          : undefined
      return {
        kind: 'turn',
        turnItemId: itemId,
        turn,
        clientMessageId: submission.clientMessageId,
        fence: submission.fence,
        ...(retryProof && { retryProof })
      }
    }
    if (sent.kind === 'refused') {
      return { kind: 'rejected' }
    }
    if (sent.kind === 'pending') {
      return submission?.dispatchState === 'unknown'
        ? { kind: 'uncertain', reason: 'unattributed' }
        : { kind: 'pending' }
    }
    if (sent.kind === 'shared' || sent.kind === 'edited' || sent.kind === 'none') {
      return {
        kind: 'uncertain',
        reason:
          sent.kind === 'shared'
            ? 'shared-turn'
            : sent.kind === 'edited'
              ? 'payload-changed'
              : 'unattributed'
      }
    }
    if (queued) {
      if (agentSessionSendBodyFingerprint(sessionId, queued.body) !== fingerprint) {
        return { kind: 'uncertain', reason: 'payload-changed' }
      }
      return queued.state === 'waiting'
        ? { kind: 'queued' }
        : { kind: 'uncertain', reason: 'unattributed' }
    }
    if (!history.ok || (await journal.operationSent(operationId))) {
      return { kind: 'uncertain', reason: 'unattributed' }
    }
    return { kind: 'unobserved' }
  } catch {
    return { kind: 'uncertain', reason: 'unread' }
  }
}

export async function submitSupplierOrderCatalogueCaseDelivery(
  host: SupplierOrderCatalogueDeliveryHost,
  delivery: SupplierOrderCatalogueCaseDelivery,
  expectedRuntimeFence: number,
  authority: (() => boolean) | { current(): Promise<boolean>; beforeRun(): boolean }
): Promise<SupplierOrderCatalogueCaseDeliveryObservation> {
  const isCurrent = typeof authority === 'function' ? authority : () => authority.current()
  const beforeRun = typeof authority === 'function' ? authority : () => authority.beforeRun()
  if (!(await isCurrent())) {
    return { kind: 'authority-changed' }
  }
  const observed = await observeSupplierOrderCatalogueCaseDelivery(host, delivery)
  if (!(await isCurrent())) {
    return { kind: 'authority-changed' }
  }
  if (observed.kind !== 'unobserved') {
    return observed
  }
  const envelope = structuredAgentSessionMessageSendMutation({
    sessionId: delivery.sessionId,
    clientOperationId: delivery.operationId,
    expectedRuntimeFence,
    body: delivery.body,
    delivery: 'queue-if-active'
  })
  try {
    const sent = await host.send(
      { callerKey: delivery.callerKey },
      {
        ...envelope,
        beforeRun: () => {
          if (!beforeRun()) {
            throw new Error('L’autorisation du dossier a changé avant l’envoi.')
          }
        }
      }
    )
    const settled = await observeSupplierOrderCatalogueCaseDelivery(host, delivery)
    if (!(await isCurrent())) {
      return { kind: 'authority-changed' }
    }
    return settled.kind !== 'unobserved'
      ? settled
      : sent.ok
        ? { kind: 'pending' }
        : { kind: 'uncertain', reason: 'host-refused' }
  } catch {
    return isCurrent() ? { kind: 'uncertain', reason: 'unread' } : { kind: 'authority-changed' }
  }
}
