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
  /** Resolves null when the PDF itself holds no readable text; rejects when the reader failed. */
  readText: (pdf: Uint8Array) => Promise<string | null>
  importInvoice: (
    supplierId: PegolottiLiveSupplierId,
    invoice: ManualSupplierInvoicePdf
  ) => Promise<unknown>
  assertCurrent: () => void
  /** Failed text reads per file across runs, so a file that never reads is eventually set aside. */
  failedReads: Map<string, number>
  now?: () => number
}

const MAX_FAILED_READS = 5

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
  failed: number
}> {
  const { directory, assertCurrent } = inbox
  const now = inbox.now ?? Date.now
  await prepareSupplierInvoiceInbox(directory)
  assertCurrent()
  const entries = await readdir(directory, { withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile() && isPdfName(entry.name))
  let imported = 0
  let toSort = 0
  let failed = 0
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
    try {
      const outcome = await sortInvoiceFile(inbox, path)
      inbox.failedReads.delete(name)
      if (outcome === 'imported') {
        imported++
      } else {
        toSort++
      }
    } catch (error) {
      // A locked file or a busy reader must not hold back the PDFs saved after it.
      assertCurrent()
      console.warn('[pegolotti] Facture reçue non triée, nouvel essai prévu.', name, error)
      failed++
    }
  }
  return { imported, toSort, pending, failed }
}

async function sortInvoiceFile(
  inbox: SupplierInvoiceInbox,
  path: string
): Promise<'imported' | 'to-sort'> {
  const { directory, assertCurrent } = inbox
  const toSort = async () => {
    await moveInto(join(directory, INVOICE_INBOX_TO_SORT), path)
    return 'to-sort' as const
  }
  const {
    invoices: [invoice]
  } = await readManualInvoicePdfs([path], assertCurrent)
  if (!invoice) {
    return toSort()
  }
  const text = await inbox.readText(invoice.pdf).catch((error: unknown) => {
    const name = basename(path)
    const attempts = (inbox.failedReads.get(name) ?? 0) + 1
    inbox.failedReads.set(name, attempts)
    if (attempts >= MAX_FAILED_READS) {
      return null
    }
    throw error
  })
  assertCurrent()
  const supplierId = text === null ? null : invoiceIssuer(text, inbox.candidates())
  if (!supplierId) {
    return toSort()
  }
  await inbox.importInvoice(supplierId, invoice)
  assertCurrent()
  await moveInto(join(directory, INVOICE_INBOX_IMPORTED), path)
  return 'imported'
}
