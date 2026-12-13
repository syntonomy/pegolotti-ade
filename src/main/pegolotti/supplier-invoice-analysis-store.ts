import type {
  PegolottiInvoiceAnalysis,
  PegolottiInvoiceAnalysisProgress,
  PegolottiLiveSupplierId,
  PegolottiOrderSource
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { SupplierIdentity } from './supplier-adapter'
import { recordInvoicePromotionPeriods } from './supplier-invoice-promotions'
import type { PegolottiInvoiceLocalRead } from '../../shared/pegolotti-invoice-analysis-activity'
import {
  initializeSupplierInvoiceLocalReadings,
  readLastSupplierInvoiceLocalRead,
  recordSupplierInvoiceLocalRead
} from './supplier-invoice-local-reading'
import {
  initializeSupplierInvoiceAnalysisBacklog,
  invoiceParserProfile,
  invoiceParserVersion,
  parkSupplierInvoiceAnalysis,
  pendingSupplierInvoiceIds,
  readSupplierInvoiceAnalysisBacklog,
  type SupplierInvoiceAnalysisFailure
} from './supplier-invoice-analysis-backlog'
export { readStoredSupplierInvoice } from './stored-supplier-invoice'
import {
  initializeSupplierInvoiceCorrections,
  supplierInvoiceHasConfirmedLines
} from './supplier-invoice-correction-journal'
import { initializeSupplierInvoiceRelationAnalysisPins } from './supplier-invoice-relation-schema'
import {
  initializeInvoiceReconstructionProofs,
  invoiceReconstructionDigest
} from './supplier-invoice-reconstruction-proof'
import {
  isMissingFromPortalHistory,
  reconstructNewInvoiceSource,
  restoreMissingSupplierInvoiceOrders
} from './supplier-invoice-reconstruction'

export {
  invoiceParserVersion,
  invoiceParserProfile,
  pendingSupplierInvoiceIds
} from './supplier-invoice-analysis-backlog'

export function supplierInvoiceAnalysisStore(
  withDatabase: <T>(read: (db: Database) => T) => T,
  supplier: (id: PegolottiLiveSupplierId) => SupplierIdentity | undefined,
  invalidatePurchases: () => void
) {
  const profile = (id: PegolottiLiveSupplierId) => invoiceParserProfile(supplier(id))
  return {
    pending: (id: PegolottiLiveSupplierId, limit: number) =>
      withDatabase((db) => pendingSupplierInvoiceIds(db, id, limit, profile(id))),
    read: (id: PegolottiLiveSupplierId, invoiceId: string) =>
      withDatabase((db) => readSupplierInvoiceAnalysis(db, id, invoiceId)),
    reference: (id: PegolottiLiveSupplierId, invoiceId: string) =>
      withDatabase((db) => readSupplierInvoiceAnalysisReference(db, id, invoiceId)),
    progress: (id: PegolottiLiveSupplierId) =>
      withDatabase((db) => readSupplierInvoiceAnalysisProgress(db, id, profile(id))),
    backlog: (id: PegolottiLiveSupplierId) =>
      withDatabase((db) => readSupplierInvoiceAnalysisBacklog(db, id, profile(id))),
    park: (id: PegolottiLiveSupplierId, failure: SupplierInvoiceAnalysisFailure) =>
      withDatabase((db) => parkSupplierInvoiceAnalysis(db, id, failure)),
    save(
      id: PegolottiLiveSupplierId,
      invoiceId: string,
      analysis: PegolottiInvoiceAnalysis,
      sourceHash?: string,
      localRead?: PegolottiInvoiceLocalRead
    ) {
      const adapter = supplier(id)
      withDatabase((db) =>
        writeSupplierInvoiceAnalysis(
          db,
          id,
          invoiceId,
          analysis,
          adapter?.orderSource,
          invoiceParserProfile(adapter),
          sourceHash,
          localRead
        )
      )
      invalidatePurchases()
    }
  }
}

export function initializeSupplierInvoiceAnalysisSchema(
  db: Database,
  suppliers: readonly SupplierIdentity[]
): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierInvoiceAnalyses (
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      invoiceId TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('complete', 'partial', 'unavailable')),
      number TEXT,
      issuedOn TEXT,
      totalTtcCents INTEGER,
      result TEXT NOT NULL,
      parserVersion INTEGER NOT NULL DEFAULT 1,
      parserProfile TEXT,
      PRIMARY KEY (supplierId, invoiceId)
    );
  `)
  initializeSupplierInvoiceCorrections(db)
  const analysisColumns = new Set(
    db
      .prepare('PRAGMA table_info(supplierInvoiceAnalyses)')
      .all()
      .map(({ name }) => name)
  )
  if (!analysisColumns.has('parserVersion')) {
    db.exec(
      'ALTER TABLE supplierInvoiceAnalyses ADD COLUMN parserVersion INTEGER NOT NULL DEFAULT 1'
    )
  }
  if (!analysisColumns.has('parserProfile')) {
    db.exec('ALTER TABLE supplierInvoiceAnalyses ADD COLUMN parserProfile TEXT')
  }
  initializeSupplierInvoiceRelationAnalysisPins(db)
  initializeSupplierInvoiceAnalysisBacklog(db)
  initializeSupplierInvoiceLocalReadings(db, analysisColumns)
  initializeInvoiceReconstructionProofs(db)
  restoreMissingSupplierInvoiceOrders(
    db,
    suppliers.filter(({ orderSource }) => orderSource === 'invoice').map(({ id }) => id)
  )
}

export function readSupplierInvoiceAnalysis(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string
): PegolottiInvoiceAnalysis | null {
  const saved = readSupplierInvoiceAnalysisReference(db, supplierId, invoiceId)
  return saved ? (JSON.parse(saved.result) as PegolottiInvoiceAnalysis) : null
}

export type SupplierInvoiceAnalysisReference = {
  result: string
  parserVersion: number
  parserProfile: string | null
}

export function readSupplierInvoiceAnalysisReference(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string
): SupplierInvoiceAnalysisReference | null {
  const row = db
    .prepare(`
    SELECT result, parserVersion, parserProfile FROM supplierInvoiceAnalyses WHERE supplierId = ? AND invoiceId = ?
  `)
    .get(supplierId, invoiceId)
  return typeof row?.result === 'string'
    ? {
        result: row.result,
        parserVersion: Number(row.parserVersion),
        parserProfile: typeof row.parserProfile === 'string' ? row.parserProfile : null
      }
    : null
}

export function readSupplierInvoiceAnalysisProgress(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  parserProfile: string | null = null
): PegolottiInvoiceAnalysisProgress {
  const counts = db
    .prepare(`
      SELECT count(*) AS stored,
        count(*) FILTER (WHERE analysis.status = 'complete') AS complete,
        count(*) FILTER (WHERE analysis.status = 'partial') AS partial,
        count(*) FILTER (WHERE analysis.status = 'unavailable') AS unavailable,
        count(*) FILTER (WHERE analysis.invoiceId IS NULL) AS pending,
        count(reconstructed.id) AS reconstructedOrders
      FROM invoices AS invoice
      LEFT JOIN supplierInvoiceAnalyses AS analysis
        ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
      LEFT JOIN supplierOrders AS reconstructed
        ON reconstructed.supplierId = invoice.supplierId
        AND reconstructed.id = 'invoice-' || invoice.id
        AND reconstructed.source = 'invoice' AND reconstructed.sourceInvoiceId = invoice.id
      WHERE invoice.supplierId = ?
    `)
    .get(supplierId)
  const backlog = readSupplierInvoiceAnalysisBacklog(db, supplierId, parserProfile)
  const lastLocalRead = readLastSupplierInvoiceLocalRead(db, supplierId)
  return {
    supplierId,
    stored: Number(counts?.stored ?? 0),
    complete: Number(counts?.complete ?? 0),
    partial: Number(counts?.partial ?? 0),
    unavailable: Number(counts?.unavailable ?? 0),
    pending: Number(counts?.pending ?? 0),
    reconstructedOrders: Number(counts?.reconstructedOrders ?? 0),
    ...(backlog && { backlog }),
    ...(lastLocalRead && { lastLocalRead })
  }
}

export function writeSupplierInvoiceAnalysis(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string,
  analysis: PegolottiInvoiceAnalysis,
  orderSource?: PegolottiOrderSource,
  parserProfile: string | null = null,
  sourceHash?: string,
  localRead?: PegolottiInvoiceLocalRead
): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    if (!supplierInvoiceHasConfirmedLines(db, supplierId, invoiceId)) {
      writeSupplierInvoiceAnalysisInTransaction(
        db,
        supplierId,
        invoiceId,
        analysis,
        orderSource,
        parserProfile,
        sourceHash
      )
      if (sourceHash && localRead) {
        recordSupplierInvoiceLocalRead(db, supplierId, invoiceId, localRead)
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function writeSupplierInvoiceAnalysisInTransaction(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string,
  analysis: PegolottiInvoiceAnalysis,
  orderSource?: PegolottiOrderSource,
  parserProfile: string | null = null,
  sourceHash?: string
): void {
  const invoice = db
    .prepare(`
    SELECT number, issuedOn, fileName, source, CASE WHEN ? THEN pdf ELSE NULL END AS pdf
    FROM invoices WHERE supplierId = ? AND id = ?
  `)
    .get(sourceHash === undefined ? 0 : 1, supplierId, invoiceId)
  if (!invoice) {
    throw new Error('Facture introuvable.')
  }
  if (
    sourceHash !== undefined &&
    (!(invoice.pdf instanceof Uint8Array) ||
      invoiceReconstructionDigest(invoice.pdf) !== sourceHash)
  ) {
    throw new Error('Le PDF a changé pendant son analyse. Relancez sa lecture.')
  }
  const analysisJson = JSON.stringify(analysis)
  db.prepare(`
    INSERT INTO supplierInvoiceAnalyses
      (supplierId, invoiceId, status, number, issuedOn, totalTtcCents, result, parserVersion, parserProfile)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(supplierId, invoiceId) DO UPDATE SET
      status = excluded.status, number = excluded.number, issuedOn = excluded.issuedOn,
      totalTtcCents = excluded.totalTtcCents, result = excluded.result,
      parserVersion = excluded.parserVersion, parserProfile = excluded.parserProfile
  `).run(
    supplierId,
    invoiceId,
    analysis.status,
    analysis.number,
    analysis.issuedOn,
    analysis.totalTtcCents,
    analysisJson,
    invoiceParserVersion(supplierId),
    parserProfile
  )
  recordInvoicePromotionPeriods(
    db,
    supplierId,
    invoiceId,
    analysis,
    typeof invoice.issuedOn === 'string' ? invoice.issuedOn : null
  )
  if (
    orderSource === 'invoice' ||
    (orderSource === 'portal' && isMissingFromPortalHistory(db, supplierId, analysis))
  ) {
    reconstructNewInvoiceSource(
      db,
      supplierId,
      invoiceId,
      invoice,
      analysis,
      analysisJson,
      sourceHash
    )
  }
  db.prepare(
    'DELETE FROM supplierInvoiceAnalysisFailures WHERE supplierId = ? AND invoiceId = ?'
  ).run(supplierId, invoiceId)
}
