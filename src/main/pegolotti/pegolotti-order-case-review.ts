import {
  agentSessionLeaseAdmitsWriter,
  agentSessionLeaseMayBeHeld
} from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import type { Bot } from '../../shared/bot-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { PEGOLOTTI_PRODUCTS_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  authorizesOrderCaseToolCall,
  type ReviewCall,
  type ReviewLeaseRecord
} from './pegolotti-order-case-turn-authority'
import {
  observeSupplierOrderCatalogueCaseDelivery,
  submitSupplierOrderCatalogueCaseDelivery,
  type SupplierOrderCatalogueCaseDelivery,
  type SupplierOrderCatalogueCaseDeliveryObservation,
  type SupplierOrderCatalogueDeliveryHost,
  type SupplierOrderCatalogueReviewSession
} from './supplier-order-catalogue-case-delivery'
import type {
  RecordSupplierOrderCatalogueCaseResult,
  SupplierOrderCatalogueCaseReceipt,
  SupplierOrderCatalogueCaseResult
} from './supplier-order-catalogue-case-results'
import type {
  SupplierOrderCatalogueCaseRef,
  SupplierOrderCatalogueCases
} from './supplier-order-catalogue-cases'
import type { SupplierOrderCataloguePublicationCall } from './supplier-order-catalogue-publication-attempts'
import type { OrderCataloguePublicationRefusal } from './supplier-order-catalogue-proposal-evidence'

type AttestedDelivery = SupplierOrderCatalogueCaseDelivery &
  Omit<SupplierOrderCataloguePublicationCall, 'callId'>
type Proposal = Extract<SupplierOrderCatalogueCaseResult, { kind: 'proposal' }>

type OrderCaseReviewDependencies = {
  profileId: string
  isCurrentProfile(profileId: string): boolean
  cases: SupplierOrderCatalogueCases
  host: SupplierOrderCatalogueDeliveryHost
  activeManagedSession(): SupplierOrderCatalogueReviewSession | null
  listBots(): readonly Bot[]
  hasSupplier(supplierId: PegolottiLiveSupplierId): boolean
  readNativeSession(sessionId: string): ReviewLeaseRecord | null | undefined
  verifyNativeProposal(
    destination: SupplierOrderCatalogueReviewSession,
    proposal: Proposal
  ): Promise<boolean> | boolean
}

type ReviewObservation =
  | SupplierOrderCatalogueCaseDeliveryObservation
  | { kind: 'not-reserved' }
  | { kind: 'recorded'; receipt: SupplierOrderCatalogueCaseReceipt }
  | { kind: 'incomplete' }

function caseReviewPrompt({
  supplierId,
  caseId,
  evidenceRevision
}: SupplierOrderCatalogueCaseRef): string {
  return [
    'Examine ce dossier de rapprochement de commande de Pegolotti.',
    'Lis les preuves exactes avec consulter_cas_rapprochement_commande et les paramètres suivants.',
    JSON.stringify({ fournisseur: supplierId, cas: caseId, revision: evidenceRevision }),
    'Distingue produit identique, conditionnement différent et alternative. Ne propose que les références attestées dans ce dossier.',
    'Le motif label-candidates-to-review indique des libellés proches à comparer. Vérifie les caractéristiques et le format avant de qualifier le lien.',
    'Enregistre la conclusion uniquement avec conclure_examen_commande en reprenant exactement ces identifiants.',
    JSON.stringify({ supplierId, caseId, evidenceRevision }),
    'Si les preuves ne permettent pas de proposer un rapprochement, indique un motif précis avec la conclusion insufficient-evidence.'
  ].join('\n')
}

export function createPegolottiOrderCaseReview(deps: OrderCaseReviewDependencies) {
  const { cases, host } = deps

  function reviewBot(destination: SupplierOrderCatalogueReviewSession): Bot | null {
    if (!deps.isCurrentProfile(deps.profileId)) {
      return null
    }
    const bot = botOfHomeWorkspace(deps.listBots(), destination.workspaceId)
    return bot?.id === destination.botId &&
      bot.templateId === PEGOLOTTI_PRODUCTS_TEMPLATE &&
      bot.agent === 'codex' &&
      bot.permissionMode === 'ask' &&
      !bot.paused &&
      bot.chatSessionId !== destination.sessionId
      ? bot
      : null
  }

  function ownsSupplier(
    destination: SupplierOrderCatalogueReviewSession,
    supplierId: PegolottiLiveSupplierId
  ): boolean {
    const bot = reviewBot(destination)
    return (
      bot !== null &&
      deps.hasSupplier(supplierId) &&
      hasPegolottiSupplierReadAccess(bot, supplierId)
    )
  }

  function sessionAuthority(
    delivery: SupplierOrderCatalogueCaseDelivery
  ): ReviewLeaseRecord | null {
    const session = deps.activeManagedSession()
    if (
      session?.sessionId !== delivery.sessionId ||
      session.botId !== delivery.botId ||
      session.workspaceId !== delivery.workspaceId ||
      !ownsSupplier(delivery, delivery.ref.supplierId)
    ) {
      return null
    }
    const record = deps.readNativeSession(session.sessionId)
    return record?.sessionId === session.sessionId &&
      record.lease.sessionId === session.sessionId &&
      record.provider === 'codex' &&
      record.location.workspaceId === session.workspaceId &&
      isNativeLocalLocation(record.location)
      ? record
      : null
  }

  function reserve(
    suppliers: readonly PegolottiLiveSupplierId[],
    destination: SupplierOrderCatalogueReviewSession
  ) {
    if (!reviewBot(destination)) {
      return { delivery: null, more: false }
    }
    const scope = suppliers.filter((supplierId) => ownsSupplier(destination, supplierId))
    const { more } = cases.captureChanges(scope, 8)
    return { delivery: cases.reserveReviewDelivery(scope, destination, caseReviewPrompt), more }
  }

  async function reserveRetry(
    suppliers: readonly PegolottiLiveSupplierId[],
    destination: SupplierOrderCatalogueReviewSession,
    after: string | null
  ) {
    const scope = suppliers.filter((supplier) => ownsSupplier(destination, supplier))
    const size = 8
    const refs = cases.retryRefs(scope, destination, after, size + 1)
    for (const ref of refs.slice(0, size)) {
      const original = cases.readDelivery(ref, true)
      if (!original || !sessionAuthority(original)) {
        continue
      }
      const state = await observeSupplierOrderCatalogueCaseDelivery(host, original, true)
      if (state.kind === 'turn' && state.retryProof && sessionAuthority(original)) {
        const retry = cases.reserveRetry(scope, original, state.retryProof)
        if (retry) {
          return { delivery: retry, nextCursor: null }
        }
      }
    }
    return { delivery: null, nextCursor: refs.length > size ? refs[size - 1]!.caseId : null }
  }

  async function observe(ref: SupplierOrderCatalogueCaseRef): Promise<ReviewObservation> {
    const delivery = cases.readDelivery(ref)
    if (!delivery) {
      return { kind: 'not-reserved' }
    }
    if (!sessionAuthority(delivery)) {
      return { kind: 'authority-changed' }
    }
    const receipt = cases.readReceipt(ref)
    if (receipt) {
      return { kind: 'recorded', receipt }
    }
    const state = await observeSupplierOrderCatalogueCaseDelivery(host, delivery)
    return sessionAuthority(delivery) ? state : { kind: 'authority-changed' }
  }

  async function deliver(ref: SupplierOrderCatalogueCaseRef): Promise<ReviewObservation> {
    const delivery = cases.readDelivery(ref)
    if (!delivery) {
      return { kind: 'not-reserved' }
    }
    const record = sessionAuthority(delivery)
    if (!record) {
      return { kind: 'authority-changed' }
    }
    const receipt = cases.readReceipt(ref)
    if (receipt) {
      return { kind: 'recorded', receipt }
    }
    return submitSupplierOrderCatalogueCaseDelivery(
      host,
      delivery,
      record.lease.runtimeFence,
      () => {
        const current = sessionAuthority(delivery)
        return (
          current !== null &&
          (agentSessionLeaseAdmitsWriter(current.lease) ||
            !agentSessionLeaseMayBeHeld(current.lease)) &&
          cases.read(ref) !== null &&
          cases.isCurrentDelivery(ref, delivery.operationId) &&
          cases.readReceipt(ref) === null
        )
      }
    )
  }

  async function settle(ref: SupplierOrderCatalogueCaseRef): Promise<ReviewObservation> {
    const delivery = cases.readDelivery(ref)
    const observed = await observe(ref)
    const reason =
      observed.kind === 'rejected'
        ? 'native-rejected'
        : observed.kind === 'turn' &&
            (observed.turn.state === 'completed' || observed.turn.state === 'interrupted')
          ? 'turn-without-result'
          : null
    if (!reason) {
      return observed
    }
    if (
      delivery &&
      sessionAuthority(delivery) &&
      cases.isCurrentDelivery(ref, delivery.operationId) &&
      cases.parkReview(delivery.operationId, reason)
    ) {
      return { kind: 'incomplete' }
    }
    return observed
  }

  function currentCodexTurn(
    delivery: SupplierOrderCatalogueCaseDelivery,
    call: ReviewCall
  ): boolean {
    return authorizesOrderCaseToolCall(delivery, call, () =>
      cases.isCurrentDelivery(delivery.ref, delivery.operationId)
        ? sessionAuthority(delivery)
        : null
    )
  }

  async function attestedDelivery(ref: SupplierOrderCatalogueCaseRef, call: ReviewCall) {
    const delivery = cases.readDelivery(ref)
    if (!delivery || !currentCodexTurn(delivery, call)) {
      return null
    }
    const observed = await observeSupplierOrderCatalogueCaseDelivery(host, delivery)
    return observed.kind === 'turn' &&
      observed.fence === call.fence &&
      observed.turn.turnId === call.turnId &&
      observed.turn.state === 'running' &&
      currentCodexTurn(delivery, call)
      ? { ...delivery, turnItemId: observed.turnItemId, turnId: call.turnId, fence: call.fence }
      : null
  }

  function recordPublicationAttempt(
    delivery: AttestedDelivery,
    call: ReviewCall & { callId: string },
    refusal?: OrderCataloguePublicationRefusal
  ): boolean {
    const { turnId, turnItemId, fence } = delivery
    return (
      turnId === call.turnId &&
      fence === call.fence &&
      currentCodexTurn(delivery, call) &&
      cases.recordPublicationAttempt(
        delivery,
        { turnId, turnItemId, fence, callId: call.callId },
        refusal
      )
    )
  }

  async function readForCall(ref: SupplierOrderCatalogueCaseRef, call: ReviewCall) {
    const delivery = await attestedDelivery(ref, call)
    if (!delivery || !currentCodexTurn(delivery, call)) {
      return null
    }
    const evidence = cases.read(ref)
    return evidence ? { evidence, destination: delivery } : null
  }

  async function recordForCall(
    ref: SupplierOrderCatalogueCaseRef,
    call: ReviewCall,
    result: SupplierOrderCatalogueCaseResult
  ): Promise<RecordSupplierOrderCatalogueCaseResult | { status: 'unverified-turn' }> {
    const delivery = await attestedDelivery(ref, call)
    if (!delivery) {
      return { status: 'unverified-turn' }
    }
    if (result.kind === 'proposal' && !(await deps.verifyNativeProposal(delivery, result))) {
      return { status: 'proposal-unconfirmed' }
    }
    return (await attestedDelivery(ref, call))?.operationId === delivery.operationId &&
      currentCodexTurn(delivery, call)
      ? cases.recordResult(ref, delivery.botId, result, delivery.operationId)
      : { status: 'unverified-turn' }
  }

  return {
    reserve,
    reserveRetry,
    deliver,
    observe,
    settle,
    readForCall,
    recordForCall,
    recordPublicationAttempt
  }
}

export type PegolottiOrderCaseReview = ReturnType<typeof createPegolottiOrderCaseReview>
