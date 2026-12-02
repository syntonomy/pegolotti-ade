import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute } from 'node:path'
import type {
  PegolottiLiveSupplierId,
  PegolottiManualInvoiceImportResult,
  PegolottiSupplier
} from '../../shared/pegolotti'
import {
  openLocalRegularFile,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import type Database from '../sqlite/sync-database'
import { isSupplierPdf, SUPPLIER_PDF_MAX_BYTES } from './supplier-invoice-file'
import { readBoundSupplierAccount } from './supplier-account-binding'

const MAX_BATCH_FILES = 50
const MAX_BATCH_BYTES = 50 * 1024 * 1024
const PDF_TRAILER_BYTES = 4096

export type ManualSupplierInvoicePdf = {
  fileName: string
  pdf: Uint8Array
}

type ImportCounts = Pick<PegolottiManualInvoiceImportResult, 'imported' | 'duplicates'>

export function supplierManualInvoiceStorage(
  withDb: <T>(read: (db: Database) => T) => T,
  supplier: (
    id: PegolottiLiveSupplierId
  ) => Pick<PegolottiSupplier, 'invoiceImport' | 'connectorArchived'> | undefined
) {
  return {
    accountKey: (id: PegolottiLiveSupplierId) =>
      withDb((db) => readBoundSupplierAccount(db, id) ?? null),
    write(
      id: PegolottiLiveSupplierId,
      invoices: readonly ManualSupplierInvoicePdf[],
      expectedAccountKey?: string | null
    ) {
      const current = supplier(id)
      if (!current) {
        throw new Error('Fournisseur introuvable.')
      }
      if (current.connectorArchived) {
        throw new Error('Réactive le connecteur pour importer de nouvelles factures.')
      }
      if (expectedAccountKey !== undefined && current.invoiceImport !== 'manual') {
        throw new Error('L’import manuel de ce fournisseur est indisponible.')
      }
      return withDb((db) => writeManualSupplierInvoices(db, id, invoices, expectedAccountKey))
    }
  }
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

export function writeManualSupplierInvoices(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoices: readonly ManualSupplierInvoicePdf[],
  expectedAccountKey?: string | null
): ImportCounts {
  if (!invoices.length) {
    return { imported: 0, duplicates: 0 }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    if (
      expectedAccountKey !== undefined &&
      (readBoundSupplierAccount(db, supplierId) ?? null) !== expectedAccountKey
    ) {
      throw new Error(
        'Le compte associé au fournisseur a changé. Vérifiez le choix puis réessayez.'
      )
    }
    const insert = db.prepare(`
      INSERT INTO invoices (id, supplierId, currency, pdf, source, fileName)
      VALUES (?, ?, 'EUR', ?, 'manual', ?)
      ON CONFLICT(id) DO NOTHING
    `)
    let imported = 0
    for (const { fileName, pdf } of invoices) {
      const hash = createHash('sha256').update(pdf).digest('hex')
      const id = manualSupplierInvoiceId(supplierId, hash)
      const changes = Number(insert.run(id, supplierId, pdf, fileName).changes)
      if (changes === 0 && expectedAccountKey !== undefined) {
        const existing = db
          .prepare('SELECT pdf FROM invoices WHERE id = ? AND supplierId = ?')
          .get(id, supplierId) as { pdf: Uint8Array } | undefined
        if (!existing?.pdf || createHash('sha256').update(existing.pdf).digest('hex') !== hash) {
          throw new Error('Le PDF enregistré ne correspond pas au document joint.')
        }
      }
      imported += changes
    }
    db.exec('COMMIT')
    return { imported, duplicates: invoices.length - imported }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
