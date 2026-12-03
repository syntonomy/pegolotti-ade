import { translateMain } from '../i18n/main-i18n'
import { createHash } from 'node:crypto'
import { ipcMain } from 'electron'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { isPegolottiInvoicesAssistant } from '../../shared/bots/pegolotti-supplier-access'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  invoiceChatAttachmentOwnerSchema,
  type InvoiceChatAttachmentOwner,
  type PickedInvoiceChatAttachment
} from '../../shared/pegolotti-invoice-chat-attachment'
import { showSingleFlightOpenDialog } from '../ipc/dialogs/single-flight-open-dialog'
import { getAgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { parseAgentSessionAttachmentStorePath } from '../native-chat/agent-session-attachments/agent-session-attachment-references'
import { issueInvoiceChatAttachmentGrant } from '../native-chat/agent-session-attachments/pegolotti-invoice-attachment-grants'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readManualInvoicePdfs } from '../pegolotti/manual-supplier-invoice-pdfs'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiMainWindow } from './pegolotti-main-window'

const REFUSED = 'Ce PDF ne peut plus être joint à ce canal Factures.'

export function captureInvoiceChatOwner(owner: InvoiceChatAttachmentOwner) {
  const profile = state.activeOrcaProfile
  const runtime = state.runtime
  const host = getStructuredAgentSessionHost()
  const attachmentStore = getAgentSessionAttachmentStore()
  if (profile?.profile.id !== owner.profileId || !runtime || !host || !attachmentStore) {
    return null
  }
  const bot = botOfHomeWorkspace(runtime.bots.list(), owner.workspaceId)
  if (!bot) {
    return null
  }
  const currentBot = () => botOfHomeWorkspace(runtime.bots.list(), owner.workspaceId)
  const isCurrent = () => {
    const record = host.deps.store.getRecord(owner.sessionId)
    const ownerBot = currentBot()
    return (
      state.activeOrcaProfile === profile &&
      state.runtime === runtime &&
      getStructuredAgentSessionHost() === host &&
      getAgentSessionAttachmentStore() === attachmentStore &&
      ownerBot?.id === bot.id &&
      ownerBot.hostId === LOCAL_EXECUTION_HOST_ID &&
      ownerBot.pegolottiManagedRole === 'invoices' &&
      isPegolottiInvoicesAssistant(ownerBot) &&
      ownerBot.agent === 'codex' &&
      !ownerBot.paused &&
      record?.location.workspaceKind === 'folder' &&
      record.location.workspaceId === owner.workspaceId &&
      record.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
      record.location.wslDistro === null &&
      record.provider === 'codex'
    )
  }
  return isCurrent() ? { isCurrent, currentBot, host, attachmentStore } : null
}

export function registerPegolottiInvoiceChatAttachmentIpc(): void {
  ipcMain.handle(
    'pegolotti:pickInvoiceChatAttachment',
    async (event, value: unknown): Promise<PickedInvoiceChatAttachment | null> => {
      requirePegolottiMainWindow(event)
      const target = invoiceChatAttachmentOwnerSchema.parse(value)
      const owner = captureInvoiceChatOwner(target)
      const window = state.mainWindow
      const frame = event.senderFrame
      const store = owner?.attachmentStore
      const isCurrent = () =>
        !!owner?.isCurrent() &&
        !!window &&
        !window.isDestroyed() &&
        state.mainWindow === window &&
        !!frame &&
        event.senderFrame === frame &&
        event.sender.mainFrame === frame
      const assertCurrent = () => {
        if (!isCurrent()) {
          throw new Error(REFUSED)
        }
      }
      assertCurrent()
      if (!window || !store) {
        throw new Error(REFUSED)
      }
      const selected = await showSingleFlightOpenDialog(
        {
          title: translateMain(
            'pegolotti.startup.pegolotti.invoice.chat.attachment.ipc.939db5452c',
            'Attach an invoice PDF'
          ),
          properties: ['openFile'],
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        },
        window
      )
      assertCurrent()
      if (selected.canceled) {
        return null
      }
      if (selected.filePaths.length !== 1) {
        throw new Error('Choisissez un seul PDF pour ce message.')
      }
      const result = await readManualInvoicePdfs(selected.filePaths, assertCurrent)
      const invoice = result.invoices[0]
      if (!invoice) {
        throw new Error('Choisissez un PDF valide de 10 Mo maximum.')
      }
      const path = await store.storeFile(invoice.fileName, Buffer.from(invoice.pdf))
      assertCurrent()
      const file = parseAgentSessionAttachmentStorePath(store.rootDir, path)
      if (!file) {
        throw new Error(REFUSED)
      }
      const grantId = issueInvoiceChatAttachmentGrant(
        {
          ...target,
          ...file,
          sourceHash: createHash('sha256').update(invoice.pdf).digest('hex')
        },
        isCurrent
      )
      return { path, grantId }
    }
  )
}
