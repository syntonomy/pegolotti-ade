import type Database from '../sqlite/sync-database'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  PEGOLOTTI_MOBILE_PDF_CHUNK_BYTES,
  PEGOLOTTI_MOBILE_PDF_MAX_BYTES,
  type PegolottiSupplierOverview,
  type PegolottiMobileInvoicePdfChunk
} from '../../shared/pegolotti-mobile'
import { supplierInvoicePdfFilename } from './supplier-invoice-pdf-filename'

const PRICES_PER_PAGE = 500
const INVOICES_PER_PAGE = 100

export function readSupplierMobileInvoicePdf(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string,
  offset: number
): PegolottiMobileInvoicePdfChunk {
  const row = db
    .prepare(`
      SELECT length(pdf) AS byteLength, substr(pdf, ?, ?) AS data
      FROM invoices WHERE supplierId = ? AND id = ?
    `)
    .get(offset + 1, PEGOLOTTI_MOBILE_PDF_CHUNK_BYTES, supplierId, invoiceId)
  if (!row || typeof row.byteLength !== 'number' || !(row.data instanceof Uint8Array)) {
    throw new Error('Facture fournisseur introuvable.')
  }
  const { byteLength, data } = row
  if (byteLength > PEGOLOTTI_MOBILE_PDF_MAX_BYTES) {
    throw new Error('Ce PDF dépasse la taille maximale de téléchargement sur mobile.')
  }
  if (data.byteLength === 0 || offset < 0 || offset >= byteLength) {
    throw new Error('Le téléchargement du PDF n’a pas pu reprendre à cet emplacement.')
  }
  const end = offset + data.byteLength
  return {
    filename: supplierInvoicePdfFilename(supplierId, invoiceId),
    byteLength,
    offset,
    nextOffset: end < byteLength ? end : null,
    data: Buffer.from(data).toString('base64')
  }
}

export function readSupplierMobileOverview(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  { priceOffset, invoiceOffset }: { priceOffset: number; invoiceOffset: number }
): Omit<PegolottiSupplierOverview, 'connectionStatus'> {
  db.exec('BEGIN')
  const supplier = db
    .prepare(`
    SELECT lastSyncedAt, monitoring FROM suppliers WHERE id = ?
  `)
    .get(supplierId)
  const priceRows = db
    .prepare(`
    SELECT reference, name, unit, amountCents, previousAmountCents, observedAt, taxBasis
    FROM prices WHERE supplierId = ? ORDER BY reference LIMIT ? OFFSET ?
  `)
    .all(supplierId, PRICES_PER_PAGE + 1, priceOffset)
  const invoiceRows = db
    .prepare(`
    SELECT id, number, issuedOn, totalCents, fileName
    FROM invoices WHERE supplierId = ? ORDER BY issuedOn DESC, id LIMIT ? OFFSET ?
  `)
    .all(supplierId, INVOICES_PER_PAGE + 1, invoiceOffset)
  db.exec('COMMIT')
  return {
    monitoring: supplier?.monitoring === 1,
    lastSyncedAt: typeof supplier?.lastSyncedAt === 'string' ? supplier.lastSyncedAt : null,
    prices: priceRows.slice(0, PRICES_PER_PAGE).map((row) => ({
      reference: String(row.reference),
      name: String(row.name),
      unit: String(row.unit),
      amountCents: Number(row.amountCents),
      previousAmountCents:
        typeof row.previousAmountCents === 'number' ? row.previousAmountCents : null,
      observedAt: String(row.observedAt),
      taxBasis: row.taxBasis === 'HT' || row.taxBasis === 'TTC' ? row.taxBasis : null,
      currency: 'EUR'
    })),
    invoices: invoiceRows.slice(0, INVOICES_PER_PAGE).map((row) => ({
      id: String(row.id),
      number: typeof row.number === 'string' ? row.number : String(row.fileName),
      issuedOn: typeof row.issuedOn === 'string' ? row.issuedOn : null,
      totalCents: typeof row.totalCents === 'number' ? row.totalCents : null,
      currency: 'EUR'
    })),
    nextPriceOffset: priceRows.length > PRICES_PER_PAGE ? priceOffset + PRICES_PER_PAGE : null,
    nextInvoiceOffset:
      invoiceRows.length > INVOICES_PER_PAGE ? invoiceOffset + INVOICES_PER_PAGE : null
  }
}
