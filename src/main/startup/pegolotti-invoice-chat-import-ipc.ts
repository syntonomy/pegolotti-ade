import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { lstat, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { sanitizeAgentSessionAttachmentName } from '../../shared/agent-session/agent-session-attachments'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { InvoiceChatAttachmentOwner } from '../../shared/pegolotti-invoice-chat-attachment'
import {
  invoiceChatImportCandidateSchema,
  invoiceChatImportConfirmationSchema,
  invoiceChatImportMessageSchema,
  type InvoiceChatImportCandidate,
  type InvoiceChatImportReceipt,
  type InvoiceChatImportTarget
} from '../../shared/pegolotti-invoice-chat-import'
import {
  manualSupplierInvoiceId,
  readManualInvoicePdfs
} from '../pegolotti/manual-supplier-invoice-pdfs'
import type { PegolottiService } from '../pegolotti'
import { parseAgentSessionAttachmentStorePath } from '../native-chat/agent-session-attachments/agent-session-attachment-references'
import { mainProcessState as state } from './main-process-state'
import { captureInvoiceChatOwner } from './pegolotti-invoice-chat-attachment-ipc'
import { readInvoiceChatImportFromMessage } from './pegolotti-invoice-chat-import-source'
import { requirePegolottiManualInvoiceSupplier } from './pegolotti-invoice-import-ipc'
import { requirePegolottiMainWindow } from './pegolotti-main-window'

type ProfileService = (profileId: string) => PegolottiService
const changed = 'Ce message ou son PDF a changé. Relancez la préparation depuis le canal Factures.'

function captureImportOwner(event: IpcMainInvokeEvent, source: InvoiceChatAttachmentOwner) {
  requirePegolottiMainWindow(event)
  const owner = captureInvoiceChatOwner(source)
  const window = state.mainWindow
  const frame = event.senderFrame
  if (!owner || !window || !frame) {
    throw new Error(changed)
  }
  const assertCurrent = () => {
    if (
      !owner.isCurrent() ||
      state.mainWindow !== window ||
      window.isDestroyed() ||
      event.senderFrame !== frame ||
      event.sender.mainFrame !== frame
    ) {
      throw new Error(changed)
    }
  }
  return { owner, assertCurrent }
}

function captureImport(
  event: IpcMainInvokeEvent,
  source: InvoiceChatImportCandidate,
  serviceFor: ProfileService
) {
  const capture = captureImportOwner(event, source)
  const { owner } = capture
  const service = serviceFor(source.profileId)
  const assertCurrent = () => {
    capture.assertCurrent()
    if (serviceFor(source.profileId) !== service) {
      throw new Error(changed)
    }
  }
  const supplierAuthorized = (supplierId: PegolottiLiveSupplierId) => {
    const bot = owner.currentBot()
    return !!bot && hasPegolottiSupplierReadAccess(bot, supplierId)
  }
  const readProof = async () => {
    assertCurrent()
    const journal = await owner.host.journalReads(source.sessionId)
    const proof = await journal.invoiceChatAttachment(source)
    assertCurrent()
    if (!proof || proof.sourceHash !== source.sourceHash || proof.name !== source.fileName) {
      throw new Error(changed)
    }
    return proof
  }
  return { owner, service, assertCurrent, supplierAuthorized, readProof }
}

function accountRevision(
  profileId: string,
  supplierId: PegolottiLiveSupplierId,
  key: string | null
) {
  return key === null
    ? null
    : createHash('sha256')
        .update(JSON.stringify([profileId, supplierId, key]))
        .digest('hex')
}

async function readCommittedPdf(captured: ReturnType<typeof captureImport>) {
  const { owner, readProof, assertCurrent } = captured
  const proof = await readProof()
  const root = await realpath(owner.attachmentStore.rootDir)
  const folder = join(root, proof.uploadId)
  const file = join(folder, proof.name)
  const parsed = parseAgentSessionAttachmentStorePath(root, file)
  if (
    !parsed ||
    parsed.uploadId !== proof.uploadId ||
    parsed.name !== proof.name ||
    sanitizeAgentSessionAttachmentName(proof.name) !== proof.name ||
    owner.attachmentStore.isUploadInFlight(proof.uploadId)
  ) {
    throw new Error(changed)
  }
  const [directory, entry, resolved] = await Promise.all([
    lstat(folder),
    lstat(file),
    realpath(file)
  ])
  assertCurrent()
  if (!directory.isDirectory() || !entry.isFile() || resolved !== file) {
    throw new Error(changed)
  }
  const { invoices } = await readManualInvoicePdfs([file], assertCurrent)
  const pdf = invoices[0]
  if (!pdf || createHash('sha256').update(pdf.pdf).digest('hex') !== proof.sourceHash) {
    throw new Error(changed)
  }
  const current = await readProof()
  if (current.uploadId !== proof.uploadId) {
    throw new Error(changed)
  }
  return pdf
}

export function registerPegolottiInvoiceChatImportIpc(serviceForProfile: ProfileService): void {
  ipcMain.handle('pegolotti:invoiceChatImportFromMessage', async (event, raw: unknown) => {
    const message = invoiceChatImportMessageSchema.parse(raw)
    const { owner, assertCurrent } = captureImportOwner(event, message)
    assertCurrent()
    const journal = await owner.host.journalReads(message.sessionId)
    assertCurrent()
    const result = await readInvoiceChatImportFromMessage(journal, message)
    assertCurrent()
    return result
  })

  ipcMain.handle('pegolotti:invoiceChatImportTargets', async (event, rawSource: unknown) => {
    const source = invoiceChatImportCandidateSchema.parse(rawSource)
    const scope = captureImport(event, source, serviceForProfile)
    await scope.readProof()
    const targets: InvoiceChatImportTarget[] = []
    for (const { id, name } of scope.service.supplierDirectory()) {
      if (!scope.supplierAuthorized(id)) {
        continue
      }
      const { supplier } = await scope.service.readSupplierAutomation(id)
      scope.assertCurrent()
      if (
        supplier.id === id &&
        !supplier.connectorArchived &&
        supplier.invoiceImport === 'manual'
      ) {
        targets.push({
          supplierId: id,
          supplierName: name,
          accountRevision: accountRevision(
            source.profileId,
            id,
            await scope.service.invoiceWorkflow.manualImportAccountKey(id)
          )
        })
      }
    }
    return targets
  })

  ipcMain.handle(
    'pegolotti:confirmInvoiceChatImport',
    async (event, raw: unknown): Promise<InvoiceChatImportReceipt> => {
      const {
        source,
        supplierId,
        accountRevision: expected
      } = invoiceChatImportConfirmationSchema.parse(raw)
      const scope = captureImport(event, source, serviceForProfile)
      const pdf = await readCommittedPdf(scope)
      await requirePegolottiManualInvoiceSupplier(scope.service, supplierId, scope.assertCurrent)
      await scope.readProof()
      if (!scope.supplierAuthorized(supplierId)) {
        throw new Error('Ce fournisseur n’est pas accessible à l’Agent Factures.')
      }
      const accountKey = await scope.service.invoiceWorkflow.manualImportAccountKey(supplierId)
      if (accountRevision(source.profileId, supplierId, accountKey) !== expected) {
        throw new Error(
          'Le compte associé au fournisseur a changé. Vérifiez le choix puis réessayez.'
        )
      }
      scope.assertCurrent()
      const invoiceId = manualSupplierInvoiceId(supplierId, source.sourceHash)
      const receipt = await scope.service.importManualInvoices(supplierId, [pdf], accountKey)
      return {
        profileId: source.profileId,
        supplierId,
        invoiceId,
        sourceHash: source.sourceHash,
        status: receipt.imported ? 'imported' : 'already-imported'
      }
    }
  )
}
