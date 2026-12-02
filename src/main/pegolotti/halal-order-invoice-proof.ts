import { createHash } from 'node:crypto'
import type { PegolottiOrder } from '../../shared/pegolotti'
import type {
  PegolottiInvoiceOrderChoice,
  PegolottiInvoiceOrderDecision,
  PegolottiInvoiceOrderDecisionCommand,
  PegolottiInvoiceOrderReview
} from '../../shared/pegolotti-invoice-order-decision'
import type Database from '../sqlite/sync-database'
import { readBoundSupplierAccount } from './supplier-account-binding'

type DecisionInput = Omit<PegolottiInvoiceOrderDecisionCommand, 'profileId'>
const supplierId = 'halal-food-service'

const proofCtes = `
    WITH RECURSIVE
      portalReferences AS (
        SELECT upper(trim(reference)) AS reference, min(id) AS orderId, count(*) AS matches
        FROM supplierOrders WHERE supplierId = 'halal-food-service' AND source = 'portal'
        GROUP BY upper(trim(reference))
      ),
      documents AS (
        SELECT invoice.id, invoice.currency, analysis.number, analysis.issuedOn,
          coalesce(revised.revision, 0) AS revision,
          json_extract(analysis.result, '$.documentType') AS kind,
          nullif(upper(trim(json_extract(analysis.result, '$.orderReference'))), '') AS reference
        FROM supplierInvoiceAnalyses AS analysis
        JOIN invoices AS invoice
          ON invoice.supplierId = analysis.supplierId AND invoice.id = analysis.invoiceId
        LEFT JOIN supplierInvoiceAnalysisRevisions AS revised ON revised.invoiceId = invoice.id
        WHERE analysis.supplierId = 'halal-food-service' AND invoice.source = 'manual'
          AND analysis.status IN ('complete', 'partial')
          AND json_extract(analysis.result, '$.documentType') IN ('invoice', 'credit-note')
      ),
      activeDocuments AS (
        SELECT documents.* FROM documents
        WHERE NOT EXISTS (
          SELECT 1 FROM supplierInvoiceInactiveDocuments AS inactive
          WHERE inactive.supplierId = 'halal-food-service' AND inactive.invoiceId = documents.id
        )
      ),
      family(activeId, memberId) AS (
        SELECT id, id FROM activeDocuments
        UNION
        SELECT family.activeId, edge.targetId
        FROM family JOIN supplierInvoiceRelationEdges AS edge ON edge.sourceId = family.memberId
        WHERE edge.supplierId = 'halal-food-service' AND edge.kind = 'replacement' AND edge.fresh = 1
      )
`

export function readHalalOrderInvoiceProof(db: Database, orderIds?: readonly string[]) {
  const rows = db
    .prepare(`${proofCtes},
      documentReferences AS (
        SELECT family.activeId, min(documents.reference) AS reference,
          count(DISTINCT documents.reference) AS referencesFound
        FROM family JOIN documents ON documents.id = family.memberId
        GROUP BY family.activeId
      )
    SELECT active.id AS pdfId, active.number, proof.reference,
      CASE WHEN proof.referencesFound = 1 AND portal.matches = 1 THEN portal.orderId END AS orderId,
      (proof.referencesFound > 1 OR (proof.referencesFound = 1 AND coalesce(portal.matches, 0) > 1))
        AS ambiguous
    FROM activeDocuments AS active
    JOIN documentReferences AS proof ON proof.activeId = active.id
    LEFT JOIN portalReferences AS portal ON portal.reference = proof.reference
    ${orderIds?.length ? `WHERE portal.orderId IN (${orderIds.map(() => '?').join(', ')})` : ''}
    ORDER BY active.issuedOn DESC, active.id
  `)
    .all(...(orderIds ?? []))
  const documents = new Map<string, NonNullable<PegolottiOrder['linkedInvoices']>>()
  const references = new Map<string, string>()
  const ambiguousInvoices = new Set<string>()
  for (const { orderId, pdfId, number, reference, ambiguous } of rows) {
    if (typeof pdfId !== 'string') {
      continue
    }
    if (ambiguous === 1) {
      ambiguousInvoices.add(pdfId)
      continue
    }
    if (typeof reference === 'string') {
      references.set(pdfId, reference)
    }
    if (typeof orderId === 'string' && typeof number === 'string') {
      const related = documents.get(orderId) ?? []
      related.push({ id: pdfId, number })
      documents.set(orderId, related)
    }
  }
  for (const { invoiceId, orderId } of confirmedDecisions(db, orderIds)) {
    const review = readHalalOrderInvoiceReview(db, invoiceId, false)
    if (review?.confirmed?.orderId === orderId) {
      const related = documents.get(orderId) ?? []
      related.push({ id: invoiceId, number: review.number })
      documents.set(orderId, related)
      ambiguousInvoices.delete(invoiceId)
      references.set(invoiceId, review.confirmed.reference.trim().toUpperCase())
    }
  }
  return { documents, references, ambiguousInvoices }
}

function confirmedDecisions(db: Database, orderIds?: readonly string[]) {
  const accountKey = readBoundSupplierAccount(db, supplierId)
  if (!accountKey) {
    return []
  }
  const targeted = orderIds?.length ? orderIds : null
  return db
    .prepare(`
      SELECT event.invoiceId, event.orderId FROM supplierInvoiceOrderDecisions AS event
      WHERE event.accountKey = ?
      AND NOT EXISTS (
        SELECT 1 FROM supplierInvoiceOrderDecisions AS later
        WHERE later.invoiceId = event.invoiceId AND later.accountKey = event.accountKey
          AND later.sequence > event.sequence
      )
      ${targeted ? `AND event.orderId IN (${targeted.map(() => '?').join(', ')})` : ''}
    `)
    .all(accountKey, ...(targeted ?? []))
    .flatMap(({ invoiceId, orderId }) =>
      typeof invoiceId === 'string' && typeof orderId === 'string' ? [{ invoiceId, orderId }] : []
    )
}

function digest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

function readHalalOrderInvoiceReview(
  db: Database,
  invoiceId: string,
  includeHistory: boolean
): (PegolottiInvoiceOrderReview & { number: string; accountKey: string }) | null {
  const accountKey = readBoundSupplierAccount(db, supplierId)
  if (!accountKey) {
    return null
  }
  const family = db
    .prepare(`${proofCtes}
      SELECT documents.* FROM family JOIN documents ON documents.id = family.memberId
      WHERE family.activeId = ? ORDER BY documents.id
    `)
    .all(invoiceId)
  const active = family.find(({ id }) => id === invoiceId)
  if (
    active?.kind !== 'invoice' ||
    active.currency !== 'EUR' ||
    typeof active.number !== 'string'
  ) {
    return null
  }
  const references = [
    ...new Set(
      family.flatMap(({ reference }) => (typeof reference === 'string' ? [reference] : []))
    )
  ].sort()
  if (!references.length) {
    return null
  }
  const rows = db
    .prepare(`
      SELECT id, reference, orderedOn FROM supplierOrders
      WHERE supplierId = ? AND source = 'portal'
        AND upper(trim(reference)) IN (${references.map(() => '?').join(', ')})
      ORDER BY id
    `)
    .all(supplierId, ...references)
  if (references.length === 1 && rows.length < 2) {
    return null
  }
  const orders = rows.flatMap((row): PegolottiInvoiceOrderChoice[] =>
    typeof row.id === 'string' && typeof row.reference === 'string'
      ? [
          {
            id: row.id,
            reference: row.reference,
            orderedOn: typeof row.orderedOn === 'string' ? row.orderedOn : null
          }
        ]
      : []
  )
  const source = db
    .prepare('SELECT pdf FROM invoices WHERE id = ? AND supplierId = ?')
    .get(invoiceId, supplierId)
  if (!(source?.pdf instanceof Uint8Array) || !orders.length) {
    return null
  }
  const proof = digest(JSON.stringify([accountKey, digest(source.pdf), family, orders]))
  const decisions = db
    .prepare(`
    SELECT sequence, orderId, reference, proof, reason, confirmedAt
    FROM supplierInvoiceOrderDecisions
    WHERE invoiceId = ? AND accountKey = ? ORDER BY sequence DESC LIMIT ?
  `)
    .all(invoiceId, accountKey, includeHistory ? 20 : 1)
  const latest = decisions[0]
  const confirmed = latest?.proof === proof ? invoiceOrderDecision(latest) : null
  return {
    accountKey,
    number: active.number,
    references,
    orders,
    proof,
    expectedDecision: typeof latest?.sequence === 'number' ? latest.sequence : null,
    confirmed,
    previous: decisions.slice(confirmed ? 1 : 0).map(invoiceOrderDecision)
  }
}

function invoiceOrderDecision(row: Record<string, unknown>): PegolottiInvoiceOrderDecision {
  return {
    sequence: Number(row.sequence),
    orderId: String(row.orderId),
    reference: String(row.reference),
    reason: String(row.reason),
    confirmedAt: String(row.confirmedAt)
  }
}

export function previewHalalOrderInvoiceDecision(
  db: Database,
  invoiceId: string
): PegolottiInvoiceOrderReview | null {
  const review = readHalalOrderInvoiceReview(db, invoiceId, true)
  if (!review) {
    return null
  }
  const { accountKey: _accountKey, number: _number, ...result } = review
  return result
}

export function confirmHalalOrderInvoiceDecision(
  db: Database,
  input: DecisionInput
): PegolottiInvoiceOrderDecision {
  db.exec('BEGIN IMMEDIATE')
  try {
    const { invoiceId, orderId, proof, expectedDecision } = input
    const reason = input.reason.trim()
    const review =
      input.supplierId === supplierId ? readHalalOrderInvoiceReview(db, invoiceId, false) : null
    const order = review?.orders.find(({ id }) => id === orderId)
    if (!review || !order || review.proof !== proof || reason.length < 3 || reason.length > 2000) {
      throw new Error('Les pièces de rapprochement ont changé. Rouvre la vérification.')
    }
    if (review.confirmed?.orderId === orderId && review.confirmed.reason === reason) {
      db.exec('COMMIT')
      return review.confirmed
    }
    if (review.expectedDecision !== expectedDecision) {
      throw new Error('Une décision plus récente existe. Rouvre la vérification.')
    }
    const confirmedAt = new Date().toISOString()
    const { lastInsertRowid } = db
      .prepare(`
      INSERT INTO supplierInvoiceOrderDecisions
        (invoiceId, accountKey, orderId, reference, proof, reason, confirmedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
      .run(invoiceId, review.accountKey, orderId, order.reference, proof, reason, confirmedAt)
    db.exec('COMMIT')
    return {
      sequence: Number(lastInsertRowid),
      orderId,
      reference: order.reference,
      reason,
      confirmedAt
    }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
