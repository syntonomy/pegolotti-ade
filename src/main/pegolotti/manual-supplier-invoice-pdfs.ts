import { lstat, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute } from 'node:path'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  openLocalRegularFile,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import { isSupplierPdf, SUPPLIER_PDF_MAX_BYTES } from './supplier-invoice-pdf'

const MAX_BATCH_FILES = 50
const MAX_BATCH_BYTES = 50 * 1024 * 1024
const PDF_TRAILER_BYTES = 4096

export type ManualSupplierInvoicePdf = {
  fileName: string
  pdf: Uint8Array
}

function isLocalPath(path: string): boolean {
  return (
    isAbsolute(path) &&
    (process.platform !== 'win32' || (/^[a-z]:[/\\]/i.test(path) && !path.slice(2).includes(':')))
  )
}

async function readInvoice(
  path: string,
  remainingBatchBytes: number,
  assertCurrent: () => void
): Promise<ManualSupplierInvoicePdf | null> {
  const extension = extname(path)
  if (!isLocalPath(path) || extension.toLowerCase() !== '.pdf') {
    return null
  }
  const current = await lstat(path)
  assertCurrent()
  if (
    !current.isFile() ||
    current.size > Math.min(SUPPLIER_PDF_MAX_BYTES, remainingBatchBytes) ||
    current.size <= 5
  ) {
    return null
  }
  const resolved = await realpath(path)
  assertCurrent()
  if (!isLocalPath(resolved)) {
    return null
  }
  const { handle, stats } = await openLocalRegularFile(resolved)
  let pdf: Buffer
  try {
    assertCurrent()
    if (
      stats.dev !== current.dev ||
      stats.ino !== current.ino ||
      stats.size !== current.size ||
      stats.mtimeMs !== current.mtimeMs
    ) {
      return null
    }
    pdf = await readLocalFileBounded(handle, stats.size, stats.size)
    assertCurrent()
    const checked = await handle.stat()
    assertCurrent()
    if (pdf.length !== stats.size || checked.mtimeMs !== stats.mtimeMs) {
      return null
    }
  } finally {
    await handle.close()
  }
  assertCurrent()
  if (
    !isSupplierPdf(pdf) ||
    !/(?:\r|\n)%%EOF[ \t]*(?:\r|\n|$)/.test(pdf.subarray(-PDF_TRAILER_BYTES).toString('latin1'))
  ) {
    return null
  }
  const name = basename(path, extension)
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, '')
    .trim()
  return { fileName: `${name.slice(0, 196) || 'Facture'}.pdf`, pdf }
}

export async function readManualInvoicePdfs(
  paths: readonly string[],
  assertCurrent: () => void
): Promise<{ invoices: ManualSupplierInvoicePdf[]; rejected: number }> {
  const invoices: ManualSupplierInvoicePdf[] = []
  let remainingBatchBytes = MAX_BATCH_BYTES
  for (const path of paths.slice(0, MAX_BATCH_FILES)) {
    assertCurrent()
    const invoice = await readInvoice(path, remainingBatchBytes, assertCurrent).catch(() => null)
    assertCurrent()
    if (invoice) {
      invoices.push(invoice)
      remainingBatchBytes -= invoice.pdf.byteLength
    }
  }
  return { invoices, rejected: paths.length - invoices.length }
}

export function manualSupplierInvoiceId(
  supplierId: PegolottiLiveSupplierId,
  sourceHash: string
): string {
  return `manual-${supplierId}-${sourceHash}`
}
