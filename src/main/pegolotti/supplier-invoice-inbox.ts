import { lstat, mkdir, readdir, rename } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  readManualInvoicePdfs,
  type ManualSupplierInvoicePdf
} from './manual-supplier-invoice-pdfs'
import { invoiceIssuer, type InvoiceIssuerCandidate } from './supplier-invoice-issuer'

export const INVOICE_INBOX_IMPORTED = 'Importées'
export const INVOICE_INBOX_TO_SORT = 'À classer'
// Mail clients and sync tools write attachments progressively; a quiet file is a finished one.
const SETTLE_MS = 5_000
const MAX_FILES_PER_RUN = 50

export type SupplierInvoiceInbox = {
  directory: string
  candidates: () => readonly InvoiceIssuerCandidate[]
  readText: (pdf: Uint8Array) => Promise<string>
  importInvoice: (
    supplierId: PegolottiLiveSupplierId,
    invoice: ManualSupplierInvoicePdf
  ) => Promise<unknown>
  assertCurrent: () => void
  now?: () => number
}

const isPdfName = (name: string) => extname(name).toLowerCase() === '.pdf'

async function moveInto(folder: string, path: string): Promise<void> {
  const extension = extname(path)
  const stem = basename(path, extension)
  for (let copy = 0; ; copy++) {
    const target = join(folder, copy ? `${stem} (${copy})${extension}` : basename(path))
    const taken = await lstat(target).then(
      () => true,
      () => false
    )
    if (!taken) {
      await rename(path, target)
      return
    }
  }
}

export async function countUnsortedInvoices(directory: string): Promise<number> {
  const entries = await readdir(join(directory, INVOICE_INBOX_TO_SORT), {
    withFileTypes: true
  }).catch(() => [])
  return entries.filter((entry) => entry.isFile() && isPdfName(entry.name)).length
}

export async function prepareSupplierInvoiceInbox(directory: string): Promise<void> {
  await mkdir(join(directory, INVOICE_INBOX_IMPORTED), { recursive: true })
  await mkdir(join(directory, INVOICE_INBOX_TO_SORT), { recursive: true })
}

/** Files each settled PDF of the inbox under the supplier printed on it, or sets it aside to sort. */
export async function sortSupplierInvoiceInbox(inbox: SupplierInvoiceInbox): Promise<{
  imported: number
  toSort: number
  pending: boolean
}> {
  const { directory, assertCurrent } = inbox
  const now = inbox.now ?? Date.now
  await prepareSupplierInvoiceInbox(directory)
  assertCurrent()
  const entries = await readdir(directory, { withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile() && isPdfName(entry.name))
  let imported = 0
  let toSort = 0
  let pending = files.length > MAX_FILES_PER_RUN
  for (const { name } of files.slice(0, MAX_FILES_PER_RUN)) {
    assertCurrent()
    const path = join(directory, name)
    const stats = await lstat(path).catch(() => null)
    if (!stats) {
      continue
    }
    if (now() - stats.mtimeMs < SETTLE_MS) {
      pending = true
      continue
    }
    const {
      invoices: [invoice]
    } = await readManualInvoicePdfs([path], assertCurrent)
    const text = invoice ? await inbox.readText(invoice.pdf).catch(() => '') : ''
    assertCurrent()
    const supplierId = invoice ? invoiceIssuer(text, inbox.candidates()) : null
    if (!invoice || !supplierId) {
      await moveInto(join(directory, INVOICE_INBOX_TO_SORT), path)
      toSort++
      continue
    }
    await inbox.importInvoice(supplierId, invoice)
    assertCurrent()
    await moveInto(join(directory, INVOICE_INBOX_IMPORTED), path)
    imported++
  }
  return { imported, toSort, pending }
}
