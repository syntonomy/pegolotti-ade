import type { SqliteRow } from '../sqlite/sqlite-statement'
import type Database from '../sqlite/sync-database'
import { isPegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiInvoice,
  PegolottiPrice,
  PegolottiSnapshot,
  PegolottiSupplier,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import type { SupplierIdentity } from './supplier-adapter'
import { readSupplierOrderCoverage } from './supplier-order-coverage'

export function readHistoricalSupplierIdentities(
  db: Database,
  registered: readonly SupplierIdentity[]
): SupplierIdentity[] {
  const installed = new Set(registered.map(({ id }) => id))
  return db
    .prepare(`SELECT id,
      EXISTS (SELECT 1 FROM supplierOrders WHERE supplierId = suppliers.id AND source = 'portal')
        AS portalOrders,
      EXISTS (SELECT 1 FROM supplierOrders WHERE supplierId = suppliers.id AND source = 'invoice')
        AS invoiceOrders
      FROM suppliers WHERE lastSyncedAt IS NOT NULL
        OR EXISTS (SELECT 1 FROM supplierAccounts WHERE supplierId = suppliers.id)
        OR EXISTS (SELECT 1 FROM supplierOrders WHERE supplierId = suppliers.id)
        OR EXISTS (SELECT 1 FROM invoices WHERE supplierId = suppliers.id)
        OR EXISTS (SELECT 1 FROM supplierCatalogueProducts WHERE supplierId = suppliers.id)
      ORDER BY id`)
    .all()
    .flatMap(({ id, portalOrders, invoiceOrders }) => {
      if (!isPegolottiLiveSupplierId(id) || installed.has(id)) {
        return []
      }
      return [
        {
          id,
          name: id.replace(
            /(^|-)([a-z])/g,
            (_match, boundary, first: string) => (boundary ? ' ' : '') + first.toUpperCase()
          ),
          description: 'Historique du fournisseur',
          connectorArchived: true as const,
          ...(portalOrders === invoiceOrders
            ? { orderHistory: portalOrders === 1 }
            : { orderSource: portalOrders === 1 ? ('portal' as const) : ('invoice' as const) })
        }
      ]
    })
}

export function readSupplierId(
  value: unknown,
  ids: readonly PegolottiSupplierId[]
): PegolottiSupplierId {
  const id = ids.find((candidate) => candidate === value)
  if (!id) {
    throw new Error('Fournisseur introuvable.')
  }
  return id
}

export function readPrice(
  row: SqliteRow,
  ids: readonly PegolottiSupplierId[]
): Omit<PegolottiPrice, 'previousAmountCents'> {
  return {
    supplierId: readSupplierId(row.supplierId, ids),
    reference: String(row.reference),
    name: String(row.name),
    unit: String(row.unit),
    amountCents: Number(row.amountCents),
    observedAt: String(row.observedAt),
    currency: 'EUR',
    taxBasis: row.taxBasis === 'HT' || row.taxBasis === 'TTC' ? row.taxBasis : null,
    sourceUrl: typeof row.sourceUrl === 'string' ? row.sourceUrl : null,
    variant: typeof row.variant === 'string' ? row.variant : null,
    packaging: typeof row.packaging === 'string' ? row.packaging : null,
    promotion: row.promotion === 'active' || row.promotion === 'inactive' ? row.promotion : null,
    category: typeof row.category === 'string' ? row.category : null
  }
}

export function readCurrentPrice(
  row: SqliteRow,
  ids: readonly PegolottiSupplierId[]
): PegolottiPrice {
  return {
    ...readPrice(row, ids),
    previousAmountCents:
      typeof row.previousAmountCents === 'number' ? row.previousAmountCents : null
  }
}

export function readSupplierState(
  {
    id,
    name,
    description,
    invoiceImport,
    invoiceImportReason,
    invoiceChannel,
    orderHistory,
    orderSource,
    connector,
    connectorArchived
  }: SupplierIdentity,
  row: SqliteRow | undefined
): PegolottiSupplier {
  const status = row?.status
  if (
    status !== 'idle' &&
    status !== 'running' &&
    status !== 'done' &&
    status !== 'partial' &&
    status !== 'failed'
  ) {
    throw new Error('État du fournisseur invalide.')
  }
  return {
    id,
    name,
    description,
    ...(connectorArchived && { connectorArchived }),
    ...(connector === undefined ? {} : { connector }),
    ...(invoiceImport === undefined ? {} : { invoiceImport }),
    ...(invoiceImportReason && { invoiceImportReason }),
    ...(invoiceChannel && { invoiceChannel }),
    ...(orderSource !== undefined
      ? { orderHistory: true }
      : orderHistory === undefined
        ? {}
        : { orderHistory }),
    ...(orderSource === undefined ? {} : { orderSource }),
    status,
    lastSyncedAt: typeof row?.lastSyncedAt === 'string' ? row.lastSyncedAt : null,
    nextRunAt: !connectorArchived && typeof row?.nextRunAt === 'string' ? row.nextRunAt : null,
    monitoring: !connectorArchived && row?.monitoring === 1,
    error: typeof row?.error === 'string' ? row.error : null
  }
}

export function readSuppliers(
  db: Database,
  suppliers: readonly SupplierIdentity[]
): PegolottiSupplier[] {
  const rows = db
    .prepare('SELECT id, lastSyncedAt, nextRunAt, monitoring, status, error FROM suppliers')
    .all()
  const coverage = readSupplierOrderCoverage(db)
  const catalogues = new Map(
    db
      .prepare(
        'SELECT supplierId, completedAt FROM supplierCatalogueImports WHERE completedAt IS NOT NULL'
      )
      .all()
      .map(({ supplierId, completedAt }) => [supplierId, String(completedAt)])
  )
  const recovering = new Set(
    db
      .prepare(`
        SELECT recovery.supplierId FROM supplierDocumentRecoveryState recovery
        WHERE (recovery.waitingForLogin = 1 OR recovery.retryAt IS NOT NULL)
          AND recovery.runId = (
            SELECT run.id FROM supplierRuns run WHERE run.supplierId = recovery.supplierId
            ORDER BY run.startedAt DESC LIMIT 1
          )
      `)
      .all()
      .map(({ supplierId }) => String(supplierId))
  )
  return suppliers.map((supplier) => {
    const orderCoverage = coverage.get(supplier.id)
    const catalogueObservedAt = catalogues.get(supplier.id)
    return {
      ...readSupplierState(
        supplier,
        rows.find((candidate) => candidate.id === supplier.id)
      ),
      ...(orderCoverage && { orderCoverage }),
      ...(catalogueObservedAt && { catalogueObservedAt }),
      ...(recovering.has(supplier.id) && { documentRecoveryPending: true as const })
    }
  })
}

function readSupplierPrices(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  placeholders: string
): PegolottiPrice[] {
  return db
    .prepare(`
    SELECT supplierId, reference, name, unit, amountCents, previousAmountCents, observedAt,
      taxBasis, sourceUrl, variant, packaging, promotion, category
    FROM prices WHERE supplierId IN (${placeholders}) ORDER BY supplierId, reference
  `)
    .all(...ids)
    .map((row) => readCurrentPrice(row, ids))
}

export function readSupplierInvoices(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  placeholders: string,
  invoiceId?: string
): PegolottiInvoice[] {
  return db
    .prepare(`
    SELECT invoice.id, invoice.supplierId, COALESCE(invoice.number, analysis.number) AS number,
      COALESCE(invoice.issuedOn, analysis.issuedOn) AS issuedOn,
      COALESCE(invoice.totalCents, analysis.totalTtcCents) AS totalCents,
      invoice.source, invoice.fileName, analysis.status AS analysisStatus,
      CASE
        WHEN inactive.reason = 'replaced' THEN 'replaced'
        WHEN inactive.reason = 'document-changed' THEN 'relation-to-review'
        WHEN credit.invoiceId IS NOT NULL THEN 'credit-linked'
        WHEN json_valid(analysis.result) THEN CASE
          WHEN json_extract(analysis.result, '$.documentType') = 'credit-note' THEN 'credit-to-link'
        END
      END AS documentState
    FROM invoices AS invoice
    LEFT JOIN supplierInvoiceAnalyses AS analysis
      ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
    LEFT JOIN supplierInvoiceInactiveDocuments AS inactive
      ON inactive.supplierId = invoice.supplierId AND inactive.invoiceId = invoice.id
    LEFT JOIN supplierInvoiceActiveCredits AS credit
      ON credit.supplierId = invoice.supplierId AND credit.invoiceId = invoice.id
    WHERE invoice.supplierId IN (${placeholders}) ${invoiceId === undefined ? '' : 'AND invoice.id = ?'}
    ORDER BY issuedOn DESC, invoice.id
  `)
    .all(...ids, ...(invoiceId === undefined ? [] : [invoiceId]))
    .map((row): PegolottiInvoice => ({
      id: String(row.id),
      supplierId: readSupplierId(row.supplierId, ids),
      number: typeof row.number === 'string' ? row.number : null,
      issuedOn: typeof row.issuedOn === 'string' ? row.issuedOn : null,
      totalCents: typeof row.totalCents === 'number' ? row.totalCents : null,
      currency: 'EUR',
      ...(row.analysisStatus === 'complete' ||
      row.analysisStatus === 'partial' ||
      row.analysisStatus === 'unavailable'
        ? { analysisStatus: row.analysisStatus }
        : {}),
      ...(row.documentState === 'replaced' ||
      row.documentState === 'relation-to-review' ||
      row.documentState === 'credit-to-link' ||
      row.documentState === 'credit-linked'
        ? { documentState: row.documentState }
        : {}),
      ...(row.source === 'manual' && typeof row.fileName === 'string'
        ? { source: 'manual', fileName: row.fileName }
        : {})
    }))
}

export function readSupplierSnapshot(
  db: Database,
  suppliers: readonly SupplierIdentity[],
  ids: readonly PegolottiSupplierId[],
  placeholders: string
): PegolottiSnapshot {
  db.exec('BEGIN')
  try {
    return {
      suppliers: readSuppliers(db, suppliers),
      prices: readSupplierPrices(db, ids, placeholders),
      invoices: readSupplierInvoices(db, ids, placeholders)
    }
  } finally {
    db.exec('ROLLBACK')
  }
}
