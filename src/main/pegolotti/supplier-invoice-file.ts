import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PegolottiSupplierId } from '../../shared/pegolotti'
import { publishFileWithoutOverwrite } from '../filesystem/atomic-file-publication'
import type Database from '../sqlite/sync-database'

export const SUPPLIER_PDF_MAX_BYTES = 10 * 1024 * 1024

export function readStoredSupplierInvoice(
  db: Database,
  id: string,
  ids: readonly PegolottiSupplierId[],
  supplierId?: PegolottiSupplierId,
  includeTitle = false
): { id: string; pdf: Uint8Array; title?: string } {
  const titleColumn = includeTitle
    ? ", COALESCE(NULLIF(number, ''), NULLIF(fileName, '')) AS title"
    : ''
  const row = db
    .prepare(`
    SELECT id, supplierId, pdf${titleColumn}
    FROM invoices WHERE id = ? AND supplierId IN (${ids.map(() => '?').join(', ')})
  `)
    .get(id, ...ids)
  if (
    !row ||
    (supplierId !== undefined && row.supplierId !== supplierId) ||
    typeof row.id !== 'string' ||
    !/^[a-z0-9-]+$/.test(row.id) ||
    !(row.pdf instanceof Uint8Array)
  ) {
    throw new Error('Facture introuvable.')
  }
  const title = includeTitle && typeof row.title === 'string' ? row.title : undefined
  return { id: row.id, pdf: row.pdf, ...(title && { title }) }
}

export function isSupplierPdf(bytes: Uint8Array): boolean {
  return (
    bytes.length > 5 &&
    bytes.length <= SUPPLIER_PDF_MAX_BYTES &&
    Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-'
  )
}

export function encodeSupplierPdf(bytes: Uint8Array): string {
  if (!isSupplierPdf(bytes)) {
    throw new Error('Le document enregistré n’est pas un PDF valide.')
  }
  return Buffer.from(bytes).toString('base64')
}

export function publishSupplierInvoice(
  root: string,
  invoice: { id: string; pdf: Uint8Array }
): string {
  const folder = join(root, 'factures')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const path = join(folder, `${invoice.id}.pdf`)
  const draft = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(draft, invoice.pdf, { flag: 'wx', mode: 0o600 })
    if (!publishFileWithoutOverwrite(draft, path)) {
      const existing = lstatSync(path)
      if (
        !existing.isFile() ||
        existing.size !== invoice.pdf.length ||
        !readFileSync(path).equals(invoice.pdf)
      ) {
        throw new Error('Un autre fichier occupe le chemin de cette facture.')
      }
    }
  } finally {
    rmSync(draft, { force: true })
  }
  return path
}
