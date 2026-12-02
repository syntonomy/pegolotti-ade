import { readTestHostJournal } from '../../../agent-session-journal/journal-observation.test-support'
// Direct/queued admission rejects missing attachments atomically; stored claims survive clear migration.

import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentJournalSubmissionKey } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { formatNativeChatFileReference } from '../../../../../shared/native-chat/input/composer/agent-image-paste'
import { invoiceChatAttachmentOwnerSchema } from '../../../../../shared/pegolotti-invoice-chat-attachment'
import type { InvoiceChatAttachmentProof } from '../../../agent-session-attachments/pegolotti-invoice-attachment-proof'
import type { AgentJournalMessageItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionAttachmentStoreRoot } from '../../../agent-session-attachments/agent-session-attachment-references'
import { withTestAgentSessionDatabase } from '../../../../runtime/agent-session/records/agent-session-record-store-persistence.test-fixture'
import { projectStructuredItemToNativeChat } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import { readInvoiceChatImportFromMessage } from '../../../../startup/pegolotti-invoice-chat-import-source'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER as CALLER,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import {
  HOST_TEST_SESSION as SESSION,
  HOST_TEST_NOW,
  hostTestOperationId
} from './structured-agent-session-host-test-data.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

const UPLOAD = '0b6f8a52-4a3e-4c4e-9a59-1d5d1f2b8c01'
const GRANT = '24fcf49e-ca51-460f-9aac-2e199b780903'
const FILE = 'Facture test.pdf'

let rig: QueuedMessageTestRig

beforeEach(async () => {
  rig = await createQueuedMessageTestRig()
})

afterEach(() => rig.dispose())

function storedPath(name: string): string {
  return join(agentSessionAttachmentStoreRoot(rig.root), UPLOAD, name)
}

async function storeUpload(name: string): Promise<string> {
  await mkdir(join(agentSessionAttachmentStoreRoot(rig.root), UPLOAD), { recursive: true })
  await writeFile(storedPath(name), 'bytes')
  return storedPath(name)
}

function clientSend(body: AgentJournalMessageItem, delivery?: 'queue-if-active') {
  const clientOperationId = hostTestOperationId()
  const fields = { body, ...(delivery ? { delivery } : {}) }
  return rig.host.send(CALLER, {
    envelope: rig.envelope(fields, 'agentSession.send', clientOperationId),
    body,
    ...(delivery ? { delivery } : {}),
    userSend: true
  })
}

function claimedSessions(): Promise<string[]> {
  return withTestAgentSessionDatabase(rig.root, (db) =>
    db
      .prepare('SELECT session_id FROM agent_session_attachment_claims ORDER BY session_id')
      .all()
      .map((row) => String(row.session_id))
  )
}

describe('attachments at send admission', () => {
  it('names only the expired upload when a fresh one is sent beside it', async () => {
    const fresh = await storeUpload('fresh.png')
    const expiredUpload = '7c2d9e10-3f4a-4b5c-8d6e-2f1a0b9c8d02'
    const expired = join(agentSessionAttachmentStoreRoot(rig.root), expiredUpload, 'old photo.png')
    const result = await clientSend({
      kind: 'message',
      role: 'user',
      blocks: [
        { type: 'image-ref', path: fresh },
        { type: 'image-ref', path: expired }
      ]
    })
    expect(result).toMatchObject({
      ok: false,
      refusal: {
        code: 'agent_session_operation_invalid',
        details: {
          reason: 'attachmentExpired',
          expiredAttachments: [{ uploadId: expiredUpload, name: 'old photo.png' }]
        }
      }
    })
    expect((await readTestHostJournal(rig.host, SESSION)).submissions).toHaveLength(0)
    expect(await claimedSessions()).toEqual([])
    expect(existsSync(fresh)).toBe(true)
  })

  it('replays an admitted send under the same id without judging its attachments again', async () => {
    const path = await storeUpload('shot.png')
    const body: AgentJournalMessageItem = {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'image-ref', path }]
    }
    const clientOperationId = hostTestOperationId()
    const params = {
      envelope: rig.envelope({ body }, 'agentSession.send', clientOperationId),
      body,
      userSend: true as const
    }
    expect(await rig.host.send(CALLER, params)).toMatchObject({ ok: true, replayed: false })
    // Lost replies must replay acceptance even after upload deletion.
    await rm(join(agentSessionAttachmentStoreRoot(rig.root), UPLOAD), { recursive: true })
    expect(await rig.host.send(CALLER, params)).toMatchObject({ ok: true, replayed: true })
  })
})

describe('PDF selected in the Factures chat', () => {
  async function selectedInvoice() {
    await mkdir(join(agentSessionAttachmentStoreRoot(rig.root), UPLOAD), { recursive: true })
    const path = storedPath(FILE)
    await writeFile(path, '%PDF-1.4\nOriginal A\n%%EOF\n')
    const proof: InvoiceChatAttachmentProof = {
      ...invoiceChatAttachmentOwnerSchema.parse({
        profileId: 'restaurant-a',
        workspaceId: 'workspace-1',
        sessionId: SESSION
      }),
      grantId: GRANT,
      uploadId: UPLOAD,
      name: FILE,
      sourceHash: '45a0f30677f94237fb1c4f48442e30bbd87c0986bd381bb74f7a2f85018d9c28'
    }
    const body: AgentJournalMessageItem = {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: `Importe ${formatNativeChatFileReference(path)}` }]
    }
    return { proof, body }
  }

  it('ties the picker proof to one accepted message and keeps it after reopening', async () => {
    const { body, proof } = await selectedInvoice()
    const clientMessageId = hostTestOperationId()
    const fields = { body, invoiceAttachmentGrantId: GRANT }
    const params = {
      ...fields,
      envelope: rig.envelope(fields, 'agentSession.send', clientMessageId),
      userSend: true as const
    }
    expect(
      await rig.host.send(CALLER, {
        ...params,
        resolveInvoiceChatAttachment: () => ({ proof, expiresAt: HOST_TEST_NOW + 60_000 })
      })
    ).toMatchObject({ ok: true, replayed: false })
    await eventually(async () =>
      expect((await rig.submission(clientMessageId))?.handedOverAt).toBeDefined()
    )
    await rig.settleAccepted(clientMessageId, 'invoice-fixture')
    await rig.restartHostProcess()
    expect(await rig.host.send(CALLER, params)).toMatchObject({ ok: true, replayed: true })
    const journal = await rig.host.journalReads(SESSION)
    const itemId = agentJournalSubmissionKey(clientMessageId)
    const item = await journal.itemDetail(itemId)
    expect(item).not.toBeNull()
    const request = {
      profileId: 'restaurant-a',
      workspaceId: 'workspace-1',
      clientMessageId,
      expectedRevision: item!.revision
    }
    expect(await journal.invoiceChatAttachment(request)).toEqual({
      profileId: 'restaurant-a',
      workspaceId: 'workspace-1',
      sessionId: SESSION,
      uploadId: UPLOAD,
      name: FILE,
      sourceHash: '45a0f30677f94237fb1c4f48442e30bbd87c0986bd381bb74f7a2f85018d9c28',
      itemId,
      itemRevision: item!.revision
    })
    expect(
      await journal.invoiceChatAttachment({ ...request, profileId: 'restaurant-b' })
    ).toBeNull()
    expect(
      await journal.invoiceChatAttachment({ ...request, workspaceId: 'workspace-2' })
    ).toBeNull()
    expect(
      await journal.invoiceChatAttachment({
        ...request,
        expectedRevision: request.expectedRevision + 1
      })
    ).toBeNull()
    expect(await claimedSessions()).toEqual([SESSION])
    const visible = projectStructuredItemToNativeChat(item!)
    expect(visible?.journalItemRevision).toBe(item!.revision)
    const message = {
      itemId,
      sessionId: proof.sessionId,
      expectedRevision: visible!.journalItemRevision!,
      profileId: 'restaurant-a',
      workspaceId: 'workspace-1'
    }
    expect(await readInvoiceChatImportFromMessage(journal, message)).toEqual({
      kind: 'invoice-chat-import',
      profileId: 'restaurant-a',
      workspaceId: 'workspace-1',
      sessionId: SESSION,
      clientMessageId,
      expectedRevision: item!.revision,
      fileName: 'Facture test.pdf',
      sourceHash: '45a0f30677f94237fb1c4f48442e30bbd87c0986bd381bb74f7a2f85018d9c28'
    })
    await expect(
      readInvoiceChatImportFromMessage(journal, {
        ...message,
        expectedRevision: message.expectedRevision + 1
      })
    ).resolves.toBeNull()
    await expect(
      readInvoiceChatImportFromMessage(journal, { ...message, itemId: 'codex:thread:turn:0' })
    ).resolves.toBeNull()
  })

  it('refuses a grant for another workspace and never attests a typed reference', async () => {
    const { body, proof } = await selectedInvoice()
    const fields = { body, invoiceAttachmentGrantId: GRANT }
    const invalidId = hostTestOperationId()
    const invalid = await rig.host.send(CALLER, {
      ...fields,
      envelope: rig.envelope(fields, 'agentSession.send', invalidId),
      userSend: true,
      resolveInvoiceChatAttachment: () => ({
        proof: { ...proof, workspaceId: 'workspace-2' },
        expiresAt: HOST_TEST_NOW + 60_000
      })
    })
    expect(invalid.ok).toBe(false)
    expect(await claimedSessions()).toEqual([])

    const clientMessageId = hostTestOperationId()
    expect(
      await rig.host.send(CALLER, {
        envelope: rig.envelope({ body }, 'agentSession.send', clientMessageId),
        userSend: true,
        body
      })
    ).toMatchObject({ ok: true })
    await eventually(async () =>
      expect((await rig.submission(clientMessageId))?.handedOverAt).toBeDefined()
    )
    await rig.settleAccepted(clientMessageId, 'typed-pdf-reference')
    const journal = await rig.host.journalReads(SESSION)
    const item = await journal.itemDetail(agentJournalSubmissionKey(clientMessageId))
    expect(item).not.toBeNull()
    expect(await claimedSessions()).toEqual([SESSION])
    expect(
      await journal.invoiceChatAttachment({
        profileId: 'restaurant-a',
        workspaceId: 'workspace-1',
        clientMessageId,
        expectedRevision: item!.revision
      })
    ).toBeNull()
    expect(
      await readInvoiceChatImportFromMessage(journal, {
        profileId: 'restaurant-a',
        workspaceId: 'workspace-1',
        sessionId: proof.sessionId,
        itemId: item!.itemId,
        expectedRevision: item!.revision
      })
    ).toBeNull()
  })
})
