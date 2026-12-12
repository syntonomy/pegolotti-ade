import { ipcRenderer } from 'electron'
import type { PegolottiInvoiceInboxApi } from '../../shared/pegolotti-invoice-inbox'

export const pegolottiInvoiceInboxApi: PegolottiInvoiceInboxApi = {
  invoiceInbox: {
    status: () => ipcRenderer.invoke('pegolotti:invoiceInbox:status'),
    open: () => ipcRenderer.invoke('pegolotti:invoiceInbox:open')
  }
}
