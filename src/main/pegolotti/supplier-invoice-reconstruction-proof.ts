import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { readBoundSupplierAccount } from './supplier-account-binding'

const pageProof = z.array(z.int().positive().nullable())
type SourceKind = 'manual' | 'portal'
export type InvoiceReconstructionProof = {
  orderId: string
  invoiceId: string
  source: SourceKind
  sourceHash: string
  analysisHash: string
  accountKey: string | null
  pages: (number | null)[]
}

export function invoiceReconstructionDigest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

export function initializeInvoiceReconstructionProofs(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierInvoiceReconstructionProofs (
      supplierId TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      invoiceId TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      sourceHash TEXT NOT NULL,
      analysisHash TEXT NOT NULL,
      accountKey TEXT,
      source TEXT NOT NULL CHECK(source IN ('manual', 'portal')),
      observationId TEXT REFERENCES supplierInvoiceVersions(id),
      pages TEXT NOT NULL CHECK(json_valid(pages)),
      CHECK((source = 'portal') = (observationId IS NOT NULL)),
      PRIMARY KEY(supplierId, invoiceId, sourceHash, analysisHash)
    );
  `)
}

export function recordInvoiceReconstructionProof(
  db: Database,
  entry: {
    supplierId: PegolottiLiveSupplierId
    invoiceId: string
    sourceHash: string
    analysisJson: string
    source: SourceKind
    pages: readonly (number | null)[]
    previouslyReconstructed: boolean
  }
): void {
  const { supplierId, invoiceId, sourceHash, analysisJson, source, pages } = entry
  if (!pages.some((page) => page !== null)) {
    return
  }
  const accountKey = readBoundSupplierAccount(db, supplierId) ?? null
  if (
    entry.previouslyReconstructed &&
    !db
      .prepare(`SELECT 1 FROM supplierInvoiceReconstructionProofs
      WHERE supplierId = ? AND invoiceId = ? AND sourceHash = ? AND accountKey IS ?`)
      .get(supplierId, invoiceId, sourceHash, accountKey)
  ) {
    return
  }
  const observed =
    source === 'portal'
      ? db
          .prepare(`SELECT id FROM supplierInvoiceVersions
        WHERE supplierId = ? AND originalId = ? AND hash = ? AND accountKey = ?
        AND relation = 'identical' ORDER BY rowid LIMIT 1`)
          .get(supplierId, invoiceId, sourceHash, accountKey)
      : null
  if (source === 'portal' && typeof observed?.id !== 'string') {
    return
  }
  db.prepare(`INSERT INTO supplierInvoiceReconstructionProofs
    (supplierId, invoiceId, sourceHash, analysisHash, accountKey, source, observationId, pages)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(supplierId, invoiceId, sourceHash, analysisHash) DO NOTHING`).run(
    supplierId,
    invoiceId,
    sourceHash,
    invoiceReconstructionDigest(analysisJson),
    accountKey,
    source,
    typeof observed?.id === 'string' ? observed.id : null,
    JSON.stringify(pages)
  )
}

export function readInvoiceReconstructionProof(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  document: { kind: 'invoice' | 'order'; id: string }
): InvoiceReconstructionProof | null {
  const orderId = document.kind === 'invoice' ? `invoice-${document.id}` : document.id
  const current = db
    .prepare(`
    SELECT original.id AS invoiceId, original.pdf, analysis.result, original.source
    FROM supplierOrders AS orders
    JOIN invoices AS original ON original.id = orders.sourceInvoiceId AND original.supplierId = orders.supplierId
    JOIN supplierInvoiceAnalyses AS analysis ON analysis.invoiceId = original.id AND analysis.supplierId = orders.supplierId
    WHERE orders.supplierId = ? AND orders.id = ? AND orders.source = 'invoice'
    AND orders.id = 'invoice-' || original.id AND orders.detailsStatus = 'available'
    AND EXISTS (SELECT 1 FROM supplierInvoiceReconstructionProofs AS receipt
      WHERE receipt.supplierId = orders.supplierId AND receipt.invoiceId = original.id)
    AND NOT EXISTS (SELECT 1 FROM supplierInvoiceInactiveDocuments AS inactive
      WHERE inactive.supplierId = orders.supplierId AND inactive.invoiceId = original.id)
  `)
    .get(supplierId, orderId)
  if (
    typeof current?.invoiceId !== 'string' ||
    !(current.pdf instanceof Uint8Array) ||
    typeof current.result !== 'string' ||
    (current.source !== 'manual' && current.source !== 'portal')
  ) {
    return null
  }
  const sourceHash = invoiceReconstructionDigest(current.pdf)
  const analysisHash = invoiceReconstructionDigest(current.result)
  const accountKey = readBoundSupplierAccount(db, supplierId) ?? null
  const receipt = db
    .prepare(`
    SELECT pages
    FROM supplierInvoiceReconstructionProofs AS receipt
    WHERE receipt.supplierId = ? AND receipt.invoiceId = ?
      AND receipt.sourceHash = ? AND receipt.analysisHash = ?
      AND receipt.accountKey IS ? AND receipt.source = ?
      AND (receipt.source = 'manual' OR EXISTS (
        SELECT 1 FROM supplierInvoiceVersions AS proof
        WHERE proof.id = receipt.observationId AND proof.supplierId = receipt.supplierId
        AND proof.originalId = receipt.invoiceId AND proof.hash = receipt.sourceHash
        AND proof.accountKey = receipt.accountKey AND proof.relation = 'identical'
      ))
  `)
    .get(supplierId, current.invoiceId, sourceHash, analysisHash, accountKey, current.source)
  const pages = typeof receipt?.pages === 'string' && pageProof.safeParse(JSON.parse(receipt.pages))
  return pages && pages.success
    ? {
        orderId,
        invoiceId: current.invoiceId,
        source: current.source,
        sourceHash,
        analysisHash,
        accountKey,
        pages: pages.data
      }
    : null
}
