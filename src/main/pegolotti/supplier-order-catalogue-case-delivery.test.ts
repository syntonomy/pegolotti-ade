import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalSnapshot,
  AgentJournalSubmission
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { DISPATCH_REJECTED_WRITE_FAILED } from '../../shared/agent-session/requests/structured-agent-session-dispatch-rejection'
import Database from '../sqlite/sync-database'
import {
  submitSupplierOrderCatalogueCaseDelivery,
  type SupplierOrderCatalogueCaseDelivery
} from './supplier-order-catalogue-case-delivery'
import {
  initializeSupplierOrderCatalogueCaseDeliveries,
  reserveSupplierOrderCatalogueCaseDelivery
} from './supplier-order-catalogue-case-reservations'

const ref = {
  supplierId: 'metro',
  caseId: 'ambiguous-case',
  evidenceRevision: 'revision-one'
} as const
const destination = {
  botId: 'agent-produits',
  workspaceId: 'local-workspace',
  sessionId: 'produits-chat'
}
const prompt = 'Examine ce dossier de rapprochement.'

function initializeCase(db: Database): void {
  db.exec(`CREATE TABLE supplierOrderCatalogueCases (
    supplierId TEXT NOT NULL, caseId TEXT NOT NULL, evidenceRevision TEXT NOT NULL, current INTEGER NOT NULL,
    PRIMARY KEY (supplierId, caseId)
  ); CREATE TABLE supplierOrderCatalogueCaseResults (
    supplierId TEXT NOT NULL, caseId TEXT NOT NULL, evidenceRevision TEXT NOT NULL,
    PRIMARY KEY (supplierId, caseId, evidenceRevision)
  );`)
  initializeSupplierOrderCatalogueCaseDeliveries(db)
  db.prepare('INSERT INTO supplierOrderCatalogueCases VALUES (?, ?, ?, 1)').run(
    ref.supplierId,
    ref.caseId,
    ref.evidenceRevision
  )
}

type NativeHost = Parameters<typeof submitSupplierOrderCatalogueCaseDelivery>[0]

function nativeHost() {
  const cursor = { epoch: 'history', sequence: 0 }
  const snapshot: AgentJournalSnapshot = {
    sessionId: destination.sessionId,
    cursor,
    items: [],
    submissions: []
  }
  const send = vi.fn<NativeHost['send']>()
  const host: NativeHost = {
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
  return { host, send, snapshot }
}

function submission(delivery: SupplierOrderCatalogueCaseDelivery): AgentJournalSubmission {
  return {
    clientMessageId: delivery.operationId,
    fence: 7,
    payloadFingerprint: delivery.fingerprint,
    dispatchState: 'accepted',
    providerItemId: null,
    reason: null,
    submittedAt: 10,
    resolvedAt: 20
  }
}

it('reconciles the reserved message after restart when the native turn was recorded before the response was lost', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'pegolotti-native-case-delivery-'))
  const path = join(tmp, 'cases.sqlite')
  let db = new Database(path)
  try {
    initializeCase(db)
    const delivery = reserveSupplierOrderCatalogueCaseDelivery(db, ref, destination, prompt)!
    const { host, send, snapshot } = nativeHost()
    send.mockImplementationOnce(async (_caller, request) => {
      await request.beforeRun?.()
      snapshot.submissions.push(submission(delivery))
      snapshot.items.push({
        itemId: 'codex:turn-a',
        observedAt: 15,
        sequence: 1,
        revision: 1,
        body: {
          kind: 'turn',
          turnId: 'turn-a',
          state: 'running',
          userItemId: agentJournalSubmissionKey(delivery.operationId)
        }
      })
      throw new Error('Response lost')
    })
    await expect(
      submitSupplierOrderCatalogueCaseDelivery(host, delivery, 7, () => true)
    ).resolves.toEqual({ kind: 'uncertain', reason: 'unread' })
    db.close()
    db = new Database(path)
    const pinned = reserveSupplierOrderCatalogueCaseDelivery(
      db,
      ref,
      { ...destination, sessionId: 'different-chat' },
      'Autre demande'
    )!
    expect(pinned).toEqual(delivery)
    await expect(
      submitSupplierOrderCatalogueCaseDelivery(host, pinned, 8, () => true)
    ).resolves.toMatchObject({
      kind: 'turn',
      turnItemId: 'codex:turn-a',
      fence: 7,
      turn: { turnId: 'turn-a', state: 'running' }
    })
    expect(send).toHaveBeenCalledExactlyOnceWith(
      { callerKey: 'pegolotti:order-case-review:agent-produits' },
      expect.objectContaining({
        envelope: expect.objectContaining({
          sessionId: 'produits-chat',
          clientOperationId: delivery.operationId,
          expectedRuntimeFence: 7
        }),
        body: delivery.body
      })
    )
  } finally {
    db.close()
    await rm(tmp, { recursive: true, force: true })
  }
})

it('distinguishes a proven provider rejection from a recovered uncertain send and never creates a new operation for either', async () => {
  const db = new Database(':memory:')
  try {
    initializeCase(db)
    const delivery = reserveSupplierOrderCatalogueCaseDelivery(db, ref, destination, prompt)!
    const { host, send, snapshot } = nativeHost()
    snapshot.submissions = [
      { ...submission(delivery), dispatchState: 'rejected', reason: DISPATCH_REJECTED_WRITE_FAILED }
    ]
    await expect(
      submitSupplierOrderCatalogueCaseDelivery(host, delivery, 7, () => true)
    ).resolves.toEqual({ kind: 'rejected' })

    snapshot.submissions = [{ ...submission(delivery), dispatchState: 'unknown', recovered: true }]
    await expect(
      submitSupplierOrderCatalogueCaseDelivery(host, delivery, 8, () => true)
    ).resolves.toEqual({ kind: 'uncertain', reason: 'unattributed' })
    expect(send).not.toHaveBeenCalled()
  } finally {
    db.close()
  }
})
