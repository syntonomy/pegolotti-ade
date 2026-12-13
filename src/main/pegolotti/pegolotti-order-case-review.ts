import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import type { SupplierStorageClient } from './database-worker/supplier-storage-client'
import { createPegolottiOrderCaseRetryReservations } from './pegolotti-order-case-retries'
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
import type { SupplierOrderCatalogueCaseRef } from './supplier-order-catalogue-cases'
import type { SupplierOrderCataloguePublicationCall } from './supplier-order-catalogue-publication-attempts'
import type { OrderCataloguePublicationRefusal } from './supplier-order-catalogue-proposal-evidence'

type CaseDelivery = SupplierOrderCatalogueCaseDelivery
type AttestedDelivery = CaseDelivery & Omit<SupplierOrderCataloguePublicationCall, 'callId'>
type Proposal = Extract<SupplierOrderCatalogueCaseResult, { kind: 'proposal' }>

type OrderCaseReviewDependencies = {
  profileId: string
  isCurrentProfile(profileId: string): boolean
  cases: SupplierStorageClient['orderCatalogueCases']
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
      isPegolottiAssistantPermissionMode(bot.permissionMode) &&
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
    delivery: CaseDelivery,
    session = deps.activeManagedSession()
  ): ReviewLeaseRecord | null {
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

  async function managedSessionAuthority(
    delivery: CaseDelivery,
    active = deps.activeManagedSession
  ) {
    const expected = cases.revision()
    const previous = sessionAuthority(delivery, active())
    if (
      !previous ||
      !(await cases.ownsReviewSession(delivery.botId, delivery.workspaceId, delivery.sessionId)) ||
      cases.revision() !== expected
    ) {
      return null
    }
    const current = sessionAuthority(delivery, active())
    return current?.lease.runtimeFence === previous.lease.runtimeFence ? current : null
  }

  async function reserve(
    suppliers: readonly PegolottiLiveSupplierId[],
    destination: SupplierOrderCatalogueReviewSession
  ) {
    if (!reviewBot(destination)) {
      return { delivery: null, more: false }
    }
    const scope = suppliers.filter((supplierId) => ownsSupplier(destination, supplierId))
    const { more } = await cases.captureChanges(scope, 8)
    return { delivery: await cases.reserveReviewDelivery(scope, destination), more }
  }

  const reserveRetry = createPegolottiOrderCaseRetryReservations({
    cases,
    host,
    ownsSupplier,
    managedSessionAuthority
  })

  async function observe(ref: SupplierOrderCatalogueCaseRef): Promise<ReviewObservation> {
    const delivery = await cases.readDelivery(ref)
    if (!delivery) {
      return { kind: 'not-reserved' }
    }
    if (!(await managedSessionAuthority(delivery))) {
      return { kind: 'authority-changed' }
    }
    const receipt = await cases.readReceipt(ref)
    if (receipt) {
      return { kind: 'recorded', receipt }
    }
    const state = await observeSupplierOrderCatalogueCaseDelivery(host, delivery)
    return (await managedSessionAuthority(delivery)) ? state : { kind: 'authority-changed' }
  }

  async function deliver(ref: SupplierOrderCatalogueCaseRef): Promise<ReviewObservation> {
    const delivery = await cases.readDelivery(ref)
    if (!delivery) {
      return { kind: 'not-reserved' }
    }
    const record = await managedSessionAuthority(delivery)
    if (!record) {
      return { kind: 'authority-changed' }
    }
    const receipt = await cases.readReceipt(ref)
    if (receipt) {
      return { kind: 'recorded', receipt }
    }
    let authorityRevision: number | undefined
    return submitSupplierOrderCatalogueCaseDelivery(host, delivery, record.lease.runtimeFence, {
      async current() {
        const expected = cases.revision()
        const current = await managedSessionAuthority(delivery)
        const valid =
          current !== null &&
          (agentSessionLeaseAdmitsWriter(current.lease) ||
            !agentSessionLeaseMayBeHeld(current.lease)) &&
          (await cases.read(ref)) !== null &&
          (await cases.isCurrentDelivery(ref, delivery.operationId)) &&
          (await cases.readReceipt(ref)) === null
        if (!valid || cases.revision() !== expected) {
          return false
        }
        authorityRevision = expected
        return true
      },
      beforeRun() {
        const current = sessionAuthority(delivery)
        return (
          authorityRevision !== undefined &&
          cases.revision() === authorityRevision &&
          current !== null &&
          current.lease.runtimeFence === record.lease.runtimeFence &&
          (agentSessionLeaseAdmitsWriter(current.lease) ||
            !agentSessionLeaseMayBeHeld(current.lease))
        )
      }
    })
  }

  async function settle(ref: SupplierOrderCatalogueCaseRef): Promise<ReviewObservation> {
    const delivery = await cases.readDelivery(ref)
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
      (await managedSessionAuthority(delivery)) &&
      (await cases.isCurrentDelivery(ref, delivery.operationId)) &&
      (await cases.parkReview(delivery.operationId, reason))
    ) {
      return { kind: 'incomplete' }
    }
    return observed
  }

  async function currentCodexTurn(delivery: CaseDelivery, call: ReviewCall): Promise<boolean> {
    const expected = cases.revision()
    if (
      !(await managedSessionAuthority(delivery)) ||
      !(await cases.isCurrentDelivery(delivery.ref, delivery.operationId)) ||
      cases.revision() !== expected
    ) {
      return false
    }
    return authorizesOrderCaseToolCall(delivery, call, () => sessionAuthority(delivery))
  }

  async function attestedDelivery(ref: SupplierOrderCatalogueCaseRef, call: ReviewCall) {
    const delivery = await cases.readDelivery(ref)
    if (!delivery || !(await currentCodexTurn(delivery, call))) {
      return null
    }
    const observed = await observeSupplierOrderCatalogueCaseDelivery(host, delivery)
    return observed.kind === 'turn' &&
      observed.fence === call.fence &&
      observed.turn.turnId === call.turnId &&
      observed.turn.state === 'running' &&
      (await currentCodexTurn(delivery, call))
      ? { ...delivery, turnItemId: observed.turnItemId, turnId: call.turnId, fence: call.fence }
      : null
  }

  async function recordPublicationAttempt(
    delivery: AttestedDelivery,
    call: ReviewCall & { callId: string },
    refusal?: OrderCataloguePublicationRefusal
  ): Promise<boolean> {
    const { turnId, turnItemId, fence } = delivery
    return (
      turnId === call.turnId &&
      fence === call.fence &&
      (await currentCodexTurn(delivery, call)) &&
      (await cases.recordPublicationAttempt(
        delivery,
        { turnId, turnItemId, fence, callId: call.callId },
        refusal
      ))
    )
  }

  async function readForCall(ref: SupplierOrderCatalogueCaseRef, call: ReviewCall) {
    const delivery = await attestedDelivery(ref, call)
    if (!delivery || !(await currentCodexTurn(delivery, call))) {
      return null
    }
    const evidence = await cases.read(ref)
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
      (await currentCodexTurn(delivery, call))
      ? await cases.recordResult(ref, delivery.botId, result, delivery.operationId)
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
