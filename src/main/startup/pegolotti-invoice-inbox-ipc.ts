import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import type { PegolottiInvoiceInboxStatus } from '../../shared/pegolotti-invoice-inbox'
import {
  countUnsortedInvoices,
  prepareSupplierInvoiceInbox
} from '../pegolotti/supplier-invoice-inbox'
import { pegolottiInvoiceInboxDirectory } from './pegolotti-invoice-inbox-watch'
import { requirePegolottiActiveProfile } from './pegolotti-main-window'

export function registerPegolottiInvoiceInboxIpc(
  requireMainWindow: (event: IpcMainInvokeEvent) => void
): void {
  ipcMain.handle(
    'pegolotti:invoiceInbox:status',
    async (event): Promise<PegolottiInvoiceInboxStatus> => {
      requireMainWindow(event)
      const directory = pegolottiInvoiceInboxDirectory(requirePegolottiActiveProfile())
      return { unsorted: await countUnsortedInvoices(directory) }
    }
  )
  ipcMain.handle('pegolotti:invoiceInbox:open', async (event): Promise<void> => {
    requireMainWindow(event)
    const directory = pegolottiInvoiceInboxDirectory(requirePegolottiActiveProfile())
    await prepareSupplierInvoiceInbox(directory)
    const failure = await shell.openPath(directory)
    if (failure) {
      throw new Error(failure)
    }
  })
}
