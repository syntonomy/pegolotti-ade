import type {
  PegolottiInvoiceRelationTarget,
  PegolottiInvoiceRelationTargets,
  PegolottiInvoiceRelationTargetsResult
} from '../../shared/pegolotti-invoice-relations'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'

function target(row: SqliteRow): PegolottiInvoiceRelationTarget {
  return {
    id: String(row.id),
    title: typeof row.title === 'string' ? row.title : 'Facture PDF',
    issuedOn: typeof row.issuedOn === 'string' ? row.issuedOn : null
  }
}

export function readSupplierInvoiceRelationTargets(
  db: Database,
  { supplierId, invoiceId, kind, search }: Omit<PegolottiInvoiceRelationTargets, 'profileId'>
): PegolottiInvoiceRelationTargetsResult {
  const source = db
    .prepare(`
    SELECT json_extract(analysis.result, '$.documentType') AS kind
    FROM invoices AS invoice JOIN supplierInvoiceAnalyses AS analysis
      ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
    WHERE invoice.supplierId = ? AND invoice.id = ? AND analysis.status IN ('complete', 'partial')
  `)
    .get(supplierId, invoiceId)
  if (
    (source?.kind !== 'invoice' && source?.kind !== 'credit-note') ||
    (kind === 'credit' && source.kind !== 'credit-note')
  ) {
    throw new Error('La nature de cette pièce doit être vérifiée avant de la rattacher.')
  }
  const linked = db
    .prepare(`
    SELECT invoice.id, coalesce(analysis.number, invoice.number, invoice.fileName) AS title,
      coalesce(analysis.issuedOn, invoice.issuedOn) AS issuedOn
    FROM supplierInvoiceRelationHeads AS event
    JOIN invoices AS invoice ON invoice.supplierId = event.supplierId AND invoice.id = event.targetId
    LEFT JOIN supplierInvoiceAnalyses AS analysis ON analysis.supplierId = invoice.supplierId
      AND analysis.invoiceId = invoice.id
    LEFT JOIN supplierAccounts AS account ON account.supplierId = event.supplierId
    WHERE event.supplierId = ? AND event.sourceId = ? AND event.kind = ? AND event.action = 'attach'
      AND (event.accountKey IS NULL OR account.accountKey = event.accountKey)
  `)
    .get(supplierId, invoiceId, kind)
  const items = db
    .prepare(`
    SELECT invoice.id, coalesce(analysis.number, invoice.number, invoice.fileName) AS title,
      coalesce(analysis.issuedOn, invoice.issuedOn) AS issuedOn
    FROM invoices AS invoice JOIN supplierInvoiceAnalyses AS analysis
      ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
    WHERE invoice.supplierId = ? AND invoice.id <> ? AND analysis.status IN ('complete', 'partial')
      AND json_extract(analysis.result, '$.documentType') = ?
      AND instr(lower(coalesce(analysis.number, invoice.number, invoice.fileName, '')), lower(?)) > 0
      AND NOT EXISTS (
        SELECT 1 FROM supplierInvoiceInactiveDocuments AS inactive
        WHERE inactive.supplierId = invoice.supplierId AND inactive.invoiceId = invoice.id
      )
    ORDER BY issuedOn DESC, invoice.id LIMIT 30
  `)
    .all(supplierId, invoiceId, kind === 'credit' ? 'invoice' : source.kind, search)
  return { items: items.map(target), linkedTarget: linked ? target(linked) : null }
}
