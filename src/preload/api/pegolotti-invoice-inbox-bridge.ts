import { ipcRenderer } from 'electron'
import type { PegolottiInvoiceInboxApi } from '../../shared/pegolotti-invoice-inbox'

export const pegolottiInvoiceInboxApi: PegolottiInvoiceInboxApi = {
  invoiceInbox: {
    status: () => ipcRenderer.invoke('pegolotti:invoiceInbox:status'),
    open: () => ipcRenderer.invoke('pegolotti:invoiceInbox:open'),
    onChange: (callback) => {
      const listener = (): void => callback()
      ipcRenderer.on('pegolotti:invoiceInboxChanged', listener)
      return () => {
        ipcRenderer.removeListener('pegolotti:invoiceInboxChanged', listener)
      }
    }
  }
}
