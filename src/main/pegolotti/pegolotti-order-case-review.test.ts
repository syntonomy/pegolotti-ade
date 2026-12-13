import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalSnapshot,
  AgentJournalSubmission,
  AgentJournalToolCallItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionSendBodyFingerprint } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { codexProviderHandle } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { PEGOLOTTI_PRODUCTS_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { makeTestBot } from '../bots/bot.test-fixture'
import Database from '../sqlite/sync-database'
import { createPegolottiOrderCaseReview } from './pegolotti-order-case-review'
import { observeSupplierOrderCatalogueCaseDelivery } from './supplier-order-catalogue-case-delivery'
import type {
  SupplierOrderCatalogueDeliveryHost,
  SupplierOrderCatalogueReviewSession
} from './supplier-order-catalogue-case-delivery'
import { writeSupplierOrders } from './supplier-orders'
import type { OrderCatalogueProposalRefusal } from './supplier-order-catalogue-proposal-evidence'
import { SupplierStorage } from './database-worker/supplier-storage-client'

const suppliers = [{ id: 'metro', name: 'METRO', description: '', orderSource: 'portal' }] as const
const destination = {
  botId: 'products-bot',
  workspaceId: folderWorkspaceKey('products'),
  sessionId: 'products-case-session'
}
const bot = makeTestBot({
  id: destination.botId,
  folderWorkspaceId: 'products',
  chatSessionId: 'products-home-session',
  agent: 'codex',
  permissionMode: 'ask',
  templateId: PEGOLOTTI_PRODUCTS_TEMPLATE
})

async function readyOrderHistory(path: string, store: SupplierStorage): Promise<void> {
  const { scanId } = await store.catalogueProducts.begin('metro')
  await store.catalogueProducts.commitPage('metro', scanId, {
    nextCursor: null,
    // Each order buys a distinct product, so each gets its own case.
    products: [1, 2, 3, 4, 5].flatMap((index) => [
      {
        id: index === 1 ? 'fresh' : `fresh-${index}`,
        name: 'Levure fraîche',
        reference: `L-${index}`
      },
      { id: index === 1 ? 'dry' : `dry-${index}`, name: 'Levure sèche', reference: `L-${index}` }
    ])
  })
  await writeOrderFixtures(path, store, ['A', 'B', 'C'])
}

async function writeOrderFixtures(
  path: string,
  store: SupplierStorage,
  ids: string[],
  name = 'Levure'
): Promise<void> {
  const db = new Database(join(path, 'suppliers.sqlite3'))
  try {
    writeSupplierOrders(
      db,
      'metro',
      ids.map((id) => ({
        id,
        reference: id,
        orderedOn: '2026-10-20',
        currency: 'EUR',
        status: null,
        totalCents: 200,
        detailsStatus: 'available',
        lines: [
          {
            name,
            reference: `L-${id.charCodeAt(0) - 64}`,
            quantity: 1,
            unitPriceCents: 200,
            totalCents: 200,
            taxBasis: 'HT'
          }
        ]
      }))
    )
  } finally {
    db.close()
  }
  await store.restaurantStore.invalidatePurchases()
  await store.restaurantStore.reconcilePurchases()
}

function nativeReviewTestHost() {
  const cursor = { epoch: 'native-epoch', sequence: 0 }
  const snapshot: AgentJournalSnapshot = {
    sessionId: destination.sessionId,
    cursor,
    items: [],
    submissions: []
  }
  const send = vi
    .fn<SupplierOrderCatalogueDeliveryHost['send']>()
    .mockImplementation(async (_caller, request) => {
      await request.beforeRun?.()
      const submission: AgentJournalSubmission = {
        clientMessageId: request.envelope.clientOperationId,
        payloadFingerprint: agentSessionSendBodyFingerprint(destination.sessionId, request.body),
        fence: 7,
        dispatchState: 'accepted',
        providerItemId: null,
        submittedAt: 10,
        resolvedAt: 11,
        reason: null
      }
      snapshot.submissions.push(submission)
      const ordinal = snapshot.submissions.length
      const turnId = ordinal === 1 ? 'case-turn' : `case-turn-${ordinal}`
      snapshot.items.push({
        itemId: `codex:${turnId}`,
        revision: 1,
        sequence: ordinal,
        observedAt: 11,
        body: {
          kind: 'turn',
          state: 'running',
          turnId,
          userItemId: agentJournalSubmissionKey(submission.clientMessageId)
        }
      })
      return {
        ok: true,
        replayed: false,
        fence: 7,
        cursor,
        value: { clientMessageId: submission.clientMessageId, submission }
      }
    })
  const host: SupplierOrderCatalogueDeliveryHost = {
    send,
    history: async () => ({
      ok: true,
      page: {
        sessionId: snapshot.sessionId,
        epoch: cursor.epoch,
        direction: 'tail',
        items: [],
        submissions: [],
        removedItemIds: [],
        hasOlder: false,
        hasNewer: false,
        window: { oldest: null, newest: null, nextCursor: cursor }
      }
    }),
    journalReads: async () => ({
      operationWindow: async () => ({ complete: true, snapshot }),
      operationSent: async (operationId) =>
        snapshot.submissions.some(({ clientMessageId }) => clientMessageId === operationId)
    })
  }
  return {
    host,
    send,
    finishCurrentTurn(
      publications: readonly AgentJournalToolCallItem[] = [],
      completedAt: number | null = 12,
      end: 'success' | 'interrupted' | 'cancellation' = 'success'
    ) {
      const last = snapshot.items.at(-1)!
      if (last.body.kind !== 'turn') {
        throw new Error('No native turn to complete.')
      }
      last.body = {
        ...last.body,
        state: end === 'success' ? 'completed' : 'interrupted',
        ...(end !== 'interrupted' && { outcome: end }),
        ...(completedAt !== null && { completedAt })
      }
      for (const [index, body] of publications.entries()) {
        snapshot.items.push({
          itemId: `${last.itemId}-proposal-${index}`,
          revision: 1,
          sequence: last.sequence,
          observedAt: completedAt ?? 0,
          turnScope: { kind: 'turn', turnItemId: last.itemId },
          body
        })
      }
    }
  }
}

it('queues just one durable case and records an outcome only from its live turn in the reserved Produits chat', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-order-case-review-'))
  try {
    const firstStore = new SupplierStorage(root, suppliers)
    await readyOrderHistory(root, firstStore)
    const { host, finishCurrentTurn } = nativeReviewTestHost()
    const lease = agentSessionLeaseFixture({ sessionId: destination.sessionId })
    const fixture = agentSessionRecordFixture(lease)
    const native = {
      ...fixture,
      provider: 'codex',
      location: { ...fixture.location, workspaceId: destination.workspaceId },
      providerHandleChain: [
        { ...fixture.providerHandleChain[0]!, handle: codexProviderHandle('products-thread') }
      ]
    }
    let currentProfile = 'restaurant'
    let managed: SupplierOrderCatalogueReviewSession | null = null
    let supplierAvailable = true
    const dependencies = {
      profileId: 'restaurant',
      isCurrentProfile: (id: string) => id === currentProfile,
      host,
      activeManagedSession: () => managed,
      listBots: () => [bot],
      hasSupplier: (id: string) => supplierAvailable && id === 'metro',
      readNativeSession: () => native,
      verifyNativeProposal: () => false
    }
    const first = createPegolottiOrderCaseReview({
      ...dependencies,
      cases: firstStore.orderCatalogueCases
    })
    expect(
      (await first.reserve(['metro'], { ...destination, sessionId: 'products-home-session' }))
        .delivery
    ).toBeNull()
    const reserved = (await first.reserve(['metro'], destination)).delivery!
    expect(await firstStore.orderCatalogueCases.progress('products-bot', ['metro'])).toMatchObject({
      discovered: 3,
      assigned: 1,
      concluded: 0,
      incomplete: 0
    })
    expect(
      await firstStore.orderCatalogueCases.latestReviewSession(
        destination.botId,
        destination.workspaceId
      )
    ).toBe('products-case-session')
    expect(
      await firstStore.orderCatalogueCases.ownsReviewSession(
        destination.botId,
        destination.workspaceId,
        'products-home-session'
      )
    ).toBe(false)
    await expect(first.deliver(reserved.ref)).resolves.toEqual({ kind: 'authority-changed' })

    const store = new SupplierStorage(root, suppliers)
    const review = createPegolottiOrderCaseReview({
      ...dependencies,
      cases: store.orderCatalogueCases
    })
    managed = destination
    const continuing = (
      await review.reserve(['metro'], {
        ...destination,
        sessionId: 'changed-destination'
      })
    ).delivery
    expect(continuing).toEqual(reserved)
    await expect(review.deliver(reserved.ref)).resolves.toMatchObject({
      kind: 'turn',
      turnItemId: 'codex:case-turn',
      turn: { state: 'running' }
    })
    await expect(review.deliver(reserved.ref)).resolves.toMatchObject({ kind: 'turn' })

    const call = {
      sessionId: destination.sessionId,
      workspaceId: destination.workspaceId,
      fence: 7,
      threadId: 'products-thread',
      turnId: 'case-turn',
      signal: new AbortController().signal
    }
    const result = {
      kind: 'insufficient-evidence',
      reason: 'Deux variantes portent la même référence fournisseur.'
    } as const
    await expect(
      review.recordForCall(reserved.ref, { ...call, turnId: 'unrelated-turn' }, result)
    ).resolves.toEqual({ status: 'unverified-turn' })
    await expect(
      review.recordForCall(reserved.ref, { ...call, fence: 6 }, result)
    ).resolves.toEqual({ status: 'unverified-turn' })
    supplierAvailable = false
    await expect(review.readForCall(reserved.ref, call)).resolves.toBeNull()
    supplierAvailable = true
    currentProfile = 'other-restaurant'
    await expect(review.recordForCall(reserved.ref, call, result)).resolves.toEqual({
      status: 'unverified-turn'
    })
    currentProfile = 'restaurant'
    await expect(review.readForCall(reserved.ref, call)).resolves.toMatchObject({
      evidence: {
        line: { name: 'Levure' },
        candidates: [{ productId: 'dry-2' }, { productId: 'fresh-2' }]
      }
    })
    expect(await store.orderCatalogueCases.readReceipt(reserved.ref)).toBeNull()
    await expect(review.recordForCall(reserved.ref, call, result)).resolves.toMatchObject({
      status: 'recorded',
      receipt: { botId: 'products-bot', result }
    })
    await expect(review.recordForCall(reserved.ref, call, result)).resolves.toMatchObject({
      status: 'replayed'
    })
    await expect(review.observe(reserved.ref)).resolves.toMatchObject({ kind: 'recorded' })
    finishCurrentTurn()
    const next = (await review.reserve(['metro'], destination)).delivery!
    expect(next.ref.caseId).not.toBe(reserved.ref.caseId)
    await expect(review.deliver(next.ref)).resolves.toMatchObject({ kind: 'turn' })
    finishCurrentTurn()
    await expect(review.settle(next.ref)).resolves.toEqual({ kind: 'incomplete' })
    expect(await store.orderCatalogueCases.readReceipt(next.ref)).toBeNull()
    expect(await store.orderCatalogueCases.progress('products-bot', ['metro'])).toMatchObject({
      discovered: 3,
      assigned: 0,
      concluded: 1,
      incomplete: 1
    })
    expect(await store.orderCatalogueCases.progress('products-bot', [])).toMatchObject({
      discovered: 0
    })
    const reopened = createPegolottiOrderCaseReview({
      ...dependencies,
      cases: new SupplierStorage(root, suppliers).orderCatalogueCases
    })
    await expect(reopened.reserveRetry(['metro'], destination, null)).resolves.toMatchObject({
      delivery: null
    })
    const third = (await reopened.reserve(['metro'], destination)).delivery!
    expect(third.ref.caseId).not.toBe(reserved.ref.caseId)
    expect(third.ref.caseId).not.toBe(next.ref.caseId)
    await expect(reopened.deliver(third.ref)).resolves.toMatchObject({ kind: 'turn' })
    finishCurrentTurn([
      { kind: 'tool-call', name: 'conclure_examen_commande', input: {}, state: 'completed' }
    ])
    await expect(reopened.settle(third.ref)).resolves.toEqual({ kind: 'incomplete' })
    expect(await store.orderCatalogueCases.read(next.ref)).not.toBeNull()
    expect(
      await store.orderCatalogueCases.retryRefs(['metro'], destination, null, 8)
    ).toContainEqual(next.ref)
    await expect(
      observeSupplierOrderCatalogueCaseDelivery(host, next, true)
    ).resolves.toMatchObject({
      retryProof: { turnId: 'case-turn-2', fence: 7 }
    })

    const [{ delivery: retry }, { delivery: concurrent }] = await Promise.all([
      reopened.reserveRetry(['metro'], destination, null),
      reopened.reserveRetry(['metro'], destination, null)
    ])
    if (!retry) {
      throw new Error('La relance du premier tour sans résultat devait être réservée.')
    }
    expect(concurrent).toEqual(retry)
    expect(retry.ref).toEqual(next.ref)
    expect(retry.operationId).not.toBe(next.operationId)
    const recoveredCases = new SupplierStorage(root, suppliers).orderCatalogueCases
    const recovered = createPegolottiOrderCaseReview({ ...dependencies, cases: recoveredCases })
    expect((await recovered.reserve(['metro'], destination)).delivery).toEqual(retry)
    expect(await recoveredCases.readDelivery(next.ref, true)).toEqual(next)
    expect(await recoveredCases.progress(bot.id, ['metro'])).toMatchObject({
      retrying: 1,
      incomplete: 1
    })
    await expect(recovered.deliver(retry.ref)).resolves.toMatchObject({ kind: 'turn' })
    await expect(
      recovered.recordForCall(retry.ref, { ...call, turnId: 'case-turn-2' }, result)
    ).resolves.toEqual({ status: 'unverified-turn' })
    await expect(
      recovered.recordForCall(retry.ref, { ...call, turnId: 'case-turn-4' }, result)
    ).resolves.toMatchObject({ status: 'recorded' })
    finishCurrentTurn()
    await expect(recovered.settle(retry.ref)).resolves.toMatchObject({ kind: 'recorded' })
    await expect(recovered.reserveRetry(['metro'], destination, null)).resolves.toMatchObject({
      delivery: null
    })

    const finalStore = new SupplierStorage(root, suppliers)
    const finalReview = createPegolottiOrderCaseReview({
      ...dependencies,
      cases: finalStore.orderCatalogueCases
    })
    await writeOrderFixtures(root, finalStore, ['D'])
    const fourth = (await finalReview.reserve(['metro'], destination)).delivery!
    await finalReview.deliver(fourth.ref)
    finishCurrentTurn()
    await expect(finalReview.settle(fourth.ref)).resolves.toEqual({ kind: 'incomplete' })
    const fourthRetry = (await finalReview.reserveRetry(['metro'], destination, null)).delivery
    expect(fourthRetry?.ref).toEqual(fourth.ref)
    await finalReview.deliver(fourth.ref)
    finishCurrentTurn()
    await expect(finalReview.settle(fourth.ref)).resolves.toEqual({ kind: 'incomplete' })
    await expect(finalReview.reserveRetry(['metro'], destination, null)).resolves.toMatchObject({
      delivery: null
    })

    const articleId = (await finalStore.orderCatalogueCases.read(third.ref))?.articleId
    if (!articleId) {
      throw new Error('Le dossier possède un article dans Mon magasin.')
    }
    expect(
      await finalStore.orderCatalogueCases.retryRefs(['metro'], destination, null, 8)
    ).toContainEqual(third.ref)
    await finalStore.restaurantStore.productProposals.record({
      uid: 'existing-proposal',
      botId: bot.id,
      productId: articleId,
      candidates: [
        {
          supplierId: 'metro',
          supplierProductId: 'dry',
          kind: 'identique',
          evidence: 'Référence déjà proposée.'
        }
      ],
      newItem: true,
      publicationBaseEvent: 0
    })
    expect(
      await finalStore.orderCatalogueCases.retryRefs(['metro'], destination, null, 8)
    ).toContainEqual(third.ref)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('resumes attested prepublication failures after backoff while leaving ambiguous publications unchanged', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-publication-refusals-'))
  try {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-21T10:00:00.000Z'))
    const completedAt = Date.parse('2026-11-21T10:00:01.000Z')
    const store = new SupplierStorage(root, suppliers)
    await readyOrderHistory(root, store)
    await writeOrderFixtures(root, store, ['D'])
    const { host, finishCurrentTurn } = nativeReviewTestHost()
    const fixture = agentSessionRecordFixture(
      agentSessionLeaseFixture({ sessionId: destination.sessionId })
    )
    const native = {
      ...fixture,
      provider: 'codex',
      location: { ...fixture.location, workspaceId: destination.workspaceId },
      providerHandleChain: [
        { ...fixture.providerHandleChain[0]!, handle: codexProviderHandle('products-thread') }
      ]
    }
    const openReview = (current: SupplierStorage, active = destination) =>
      createPegolottiOrderCaseReview({
        profileId: 'restaurant',
        isCurrentProfile: (id) => id === 'restaurant',
        host,
        activeManagedSession: () => active,
        listBots: () => [bot],
        hasSupplier: (id) => id === 'metro',
        readNativeSession: () => native,
        verifyNativeProposal: () => false,
        cases: current.orderCatalogueCases
      })
    const review = openReview(store)
    const refusal: OrderCatalogueProposalRefusal = {
      kind: 'refused-before-publication',
      issues: [
        {
          code: 'candidate-unavailable',
          productId: 'fresh',
          proof: {
            source: 'catalogue',
            availability: 'unavailable',
            observedAt: '2026-11-21T09:00:00.000Z'
          }
        }
      ],
      next: 'choose-other-candidates-or-report-insufficient-evidence'
    }
    function journalCall(
      callId: string,
      name = 'conclure_examen_commande'
    ): AgentJournalToolCallItem {
      return { kind: 'tool-call', name, input: {}, callId, state: 'failed' }
    }
    async function start(turnId: string, callId: string) {
      const delivery = (await review.reserve(['metro'], destination)).delivery!
      await expect(review.deliver(delivery.ref)).resolves.toMatchObject({ kind: 'turn' })
      const call = {
        sessionId: destination.sessionId,
        workspaceId: destination.workspaceId,
        fence: 7,
        threadId: 'products-thread',
        turnId,
        callId,
        signal: new AbortController().signal
      }
      const attested = (await review.readForCall(delivery.ref, call))!.destination
      expect(await review.recordPublicationAttempt(attested, call)).toBe(true)
      return { delivery, call, attested }
    }

    const safe = await start('case-turn', 'safe-one')
    expect(
      await review.recordPublicationAttempt(safe.attested, { ...safe.call, fence: 6 }, refusal)
    ).toBe(false)
    expect(
      await review.recordPublicationAttempt(
        safe.attested,
        { ...safe.call, turnId: 'different-turn' },
        refusal
      )
    ).toBe(false)
    expect(await review.recordPublicationAttempt(safe.attested, safe.call, refusal)).toBe(true)
    expect(await review.recordPublicationAttempt(safe.attested, safe.call, refusal)).toBe(false)
    const safeSecond = { ...safe.call, callId: 'safe-two' }
    const validationVeto = {
      kind: 'refused-before-publication',
      stage: 'invalid-conclusion-arguments'
    } as const
    expect(await review.recordPublicationAttempt(safe.attested, safeSecond, validationVeto)).toBe(
      true
    )
    expect(await review.recordPublicationAttempt(safe.attested, safeSecond)).toBe(false)
    finishCurrentTurn([journalCall('safe-one'), journalCall('safe-two')], completedAt)
    await expect(review.settle(safe.delivery.ref)).resolves.toEqual({ kind: 'incomplete' })

    const interrupted = await start('case-turn-2', 'opened-before-crash')
    expect(
      await review.recordPublicationAttempt(interrupted.attested, interrupted.call, validationVeto)
    ).toBe(false)
    finishCurrentTurn([journalCall('opened-before-crash')], completedAt)
    await expect(review.settle(interrupted.delivery.ref)).resolves.toEqual({ kind: 'incomplete' })

    const partial = await start('case-turn-3', 'one-local-proof')
    expect(await review.recordPublicationAttempt(partial.attested, partial.call, refusal)).toBe(
      true
    )
    finishCurrentTurn([journalCall('one-local-proof'), journalCall('no-local-proof')], completedAt)
    await expect(review.settle(partial.delivery.ref)).resolves.toEqual({ kind: 'incomplete' })

    const generic = await start('case-turn-4', 'qualified-call')
    expect(await review.recordPublicationAttempt(generic.attested, generic.call, refusal)).toBe(
      true
    )
    finishCurrentTurn(
      [
        journalCall('qualified-call'),
        journalCall('generic', 'pegolotti_ade/proposer_rapprochement_produit')
      ],
      completedAt
    )
    await expect(review.settle(generic.delivery.ref)).resolves.toEqual({ kind: 'incomplete' })

    const reopened = openReview(new SupplierStorage(root, suppliers))
    const newer = { ...destination, sessionId: 'newer-case-session' }
    const retry = (
      await openReview(new SupplierStorage(root, suppliers), newer).reserveRetry(
        ['metro'],
        newer,
        null
      )
    ).delivery!
    expect(retry.ref).toEqual(safe.delivery.ref)
    expect(retry.sessionId).toBe(destination.sessionId)
    expect(retry.operationId).not.toBe(safe.delivery.operationId)
    expect(retry.retryOf).toBe(safe.delivery.operationId)
    expect(await reopened.recordPublicationAttempt(safe.attested, safe.call)).toBe(false)
    expect((await reopened.reserve(['metro'], destination)).delivery).toEqual(retry)
    await expect(reopened.deliver(retry.ref)).resolves.toMatchObject({ kind: 'turn' })
    finishCurrentTurn([], completedAt)
    await expect(reopened.settle(retry.ref)).resolves.toEqual({ kind: 'incomplete' })
    await expect(reopened.reserveRetry(['metro'], destination, null)).resolves.toMatchObject({
      delivery: null,
      nextCursor: null
    })

    await writeOrderFixtures(root, store, ['E'], 'Farine de blé')
    const legacy = await start('case-turn-6', 'legacy-existing-proposal')
    const articleId = (await store.orderCatalogueCases.read(legacy.delivery.ref))!.articleId!
    await store.restaurantStore.productProposals.record({
      uid: 'existing-proposal',
      botId: bot.id,
      productId: articleId,
      candidates: [
        {
          supplierId: 'metro',
          supplierProductId: 'dry',
          kind: 'alternative',
          evidence: 'Proposition existante à conserver pendant la reprise.'
        }
      ],
      newItem: true,
      publicationBaseEvent: 0
    })
    finishCurrentTurn(
      [
        {
          ...journalCall('legacy-existing-proposal'),
          output: {
            head: '',
            byteLength: 73,
            digest: 'eb68c808cf6ccb3c0a387067b126f998bff8ac438ff867e90ab4fb324c169bf6',
            truncated: true
          }
        }
      ],
      completedAt
    )
    await expect(review.settle(legacy.delivery.ref)).resolves.toEqual({ kind: 'incomplete' })
    const continued = (await reopened.reserveRetry(['metro'], destination, null)).delivery!
    expect(continued.ref).toEqual(legacy.delivery.ref)
    await expect(reopened.deliver(continued.ref)).resolves.toMatchObject({ kind: 'turn' })
    await expect(
      reopened.recordForCall(
        continued.ref,
        { ...legacy.call, turnId: 'case-turn-7' },
        {
          kind: 'insufficient-evidence',
          reason: 'Les variantes restent distinctes après relecture de la proposition existante.'
        }
      )
    ).resolves.toMatchObject({ status: 'recorded' })
    finishCurrentTurn([], completedAt)
    vi.setSystemTime(new Date('2026-11-21T10:02:00.000Z'))
    const afterRestart = openReview(new SupplierStorage(root, suppliers))
    const secondRetry = (await afterRestart.reserveRetry(['metro'], destination, null)).delivery!
    expect(secondRetry.ref).toEqual(safe.delivery.ref)
    expect(secondRetry.operationId).not.toBe(retry.operationId)
    expect(await store.orderCatalogueCases.readDelivery(safe.delivery.ref, true)).toEqual(
      safe.delivery
    )
    await expect(afterRestart.deliver(secondRetry.ref)).resolves.toMatchObject({ kind: 'turn' })
    await expect(
      afterRestart.recordForCall(
        secondRetry.ref,
        { ...safe.call, turnId: 'case-turn-8' },
        {
          kind: 'insufficient-evidence',
          reason: 'Les variantes ont été relues après reprise et restent distinctes.'
        }
      )
    ).resolves.toMatchObject({ status: 'recorded' })
  } finally {
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  }
})

it.each([
  { end: 'interrupted', completedAt: 1, deliveries: 6 },
  { end: 'interrupted', completedAt: null, deliveries: 6 },
  { end: 'cancellation', completedAt: 1, deliveries: 1 }
] as const)(
  'retries a case whose turn ended by $end at most five times, never after a Stop',
  async ({ end, completedAt, deliveries: expected }) => {
    const root = await mkdtemp(join(tmpdir(), 'pegolotti-interrupted-case-'))
    try {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-08T21:18:00.000Z'))
      const store = new SupplierStorage(root, suppliers)
      await readyOrderHistory(root, store)
      await writeOrderFixtures(root, store, ['D'])
      const { host, finishCurrentTurn } = nativeReviewTestHost()
      const fixture = agentSessionRecordFixture(
        agentSessionLeaseFixture({ sessionId: destination.sessionId })
      )
      const review = createPegolottiOrderCaseReview({
        profileId: 'restaurant',
        isCurrentProfile: (id) => id === 'restaurant',
        host,
        activeManagedSession: () => destination,
        listBots: () => [bot],
        hasSupplier: (id) => id === 'metro',
        readNativeSession: () => ({
          ...fixture,
          provider: 'codex',
          location: { ...fixture.location, workspaceId: destination.workspaceId },
          providerHandleChain: [
            { ...fixture.providerHandleChain[0]!, handle: codexProviderHandle('products-thread') }
          ]
        }),
        verifyNativeProposal: () => false,
        cases: store.orderCatalogueCases
      })
      const deliveries = new Map<string, number>()
      for (let turns = 0; turns < 60; turns += 1) {
        const delivery =
          (await review.reserve(['metro'], destination)).delivery ??
          (await review.reserveRetry(['metro'], destination, null)).delivery
        if (!delivery) {
          break
        }
        deliveries.set(delivery.ref.caseId, (deliveries.get(delivery.ref.caseId) ?? 0) + 1)
        await expect(review.deliver(delivery.ref)).resolves.toMatchObject({ kind: 'turn' })
        finishCurrentTurn([], completedAt && Date.now(), end)
        await expect(review.settle(delivery.ref)).resolves.toEqual({ kind: 'incomplete' })
        vi.setSystemTime(Date.now() + 15 * 60_000)
      }
      expect(deliveries.size).toBeGreaterThan(0)
      expect(new Set(deliveries.values())).toEqual(new Set([expected]))
    } finally {
      vi.useRealTimers()
      await rm(root, { recursive: true, force: true })
    }
  }
)
