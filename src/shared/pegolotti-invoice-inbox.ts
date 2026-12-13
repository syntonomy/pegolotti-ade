export type PegolottiInvoiceInboxStatus = { unsorted: number }

export type PegolottiInvoiceInboxApi = {
  invoiceInbox: {
    status: () => Promise<PegolottiInvoiceInboxStatus>
    open: () => Promise<void>
    onChange: (callback: () => void) => () => void
  }
}
