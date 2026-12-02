import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiInvoiceDocumentaryNet } from '../../shared/pegolotti-invoice-relations'
import type Database from '../sqlite/sync-database'

const familyLimit = 200
const safeLimit = BigInt(Number.MAX_SAFE_INTEGER)

type FamilyTotals = {
  purchase: bigint
  credits: bigint
  unknown: string[]
}

function safeCents(cents: bigint): number {
  if (cents > safeLimit || cents < -safeLimit) {
    throw new Error('Le total de cette famille dépasse la précision disponible.')
  }
  return Number(cents)
}

export function readSupplierInvoiceDocumentaryNet(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string
): PegolottiInvoiceDocumentaryNet {
  const documents = db
    .prepare(`
    WITH RECURSIVE family(id) AS (
      SELECT id FROM invoices WHERE supplierId = ? AND id = ?
      UNION
      SELECT CASE WHEN edge.sourceId = family.id THEN edge.targetId ELSE edge.sourceId END
      FROM family JOIN supplierInvoiceRelationEdges AS edge
        ON edge.sourceId = family.id OR edge.targetId = family.id
      WHERE edge.supplierId = ?
        AND (edge.accountKey IS NULL OR edge.accountKey = (
          SELECT accountKey FROM supplierAccounts WHERE supplierId = edge.supplierId
        ))
      LIMIT ?
    )
    SELECT invoice.id, upper(trim(invoice.currency)) AS currency, analysis.status,
      CASE WHEN json_valid(analysis.result) THEN json_extract(analysis.result, '$.documentType') END AS kind,
      CASE WHEN json_valid(analysis.result) THEN json_extract(analysis.result, '$.totalHtCents') END AS htCents,
      inactive.reason,
      credit.invoiceId IS NOT NULL AS creditLinked
    FROM family JOIN invoices AS invoice ON invoice.id = family.id AND invoice.supplierId = ?
    LEFT JOIN supplierInvoiceAnalyses AS analysis
      ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
    LEFT JOIN supplierInvoiceInactiveDocuments AS inactive
      ON inactive.supplierId = invoice.supplierId AND inactive.invoiceId = invoice.id
    LEFT JOIN supplierInvoiceActiveCredits AS credit
      ON credit.supplierId = invoice.supplierId AND credit.invoiceId = invoice.id
    ORDER BY invoice.id
  `)
    .all(supplierId, invoiceId, supplierId, familyLimit + 1, supplierId)
  if (documents.length === 0) {
    throw new Error('Cette facture est indisponible dans le profil actif.')
  }
  if (documents.length > familyLimit) {
    throw new Error('Cette famille de pièces dépasse la capacité de lecture.')
  }

  const perCurrency = new Map<string, FamilyTotals>()
  for (const row of documents) {
    if (row.reason === 'replaced') {
      continue
    }
    const currency =
      typeof row.currency === 'string' && /^[A-Z]{3}$/u.test(row.currency) && row.currency !== 'XXX'
        ? row.currency
        : ''
    const totals: FamilyTotals = perCurrency.get(currency) ?? {
      purchase: 0n,
      credits: 0n,
      unknown: []
    }
    const usable =
      currency &&
      row.reason !== 'document-changed' &&
      (row.status === 'complete' || row.status === 'partial') &&
      (row.kind === 'invoice' || (row.kind === 'credit-note' && row.creditLinked === 1))
    if (usable && typeof row.htCents === 'number' && Number.isSafeInteger(row.htCents)) {
      if (row.kind === 'credit-note') {
        totals.credits += BigInt(Math.abs(row.htCents))
      } else {
        totals.purchase += BigInt(row.htCents)
      }
    } else {
      totals.unknown.push(String(row.id))
    }
    perCurrency.set(currency, totals)
  }

  return {
    documentCount: documents.length,
    totals: [...perCurrency.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([currency, totals]) => {
        const knownNet = safeCents(totals.purchase - totals.credits)
        return {
          currency: currency || null,
          purchaseHtCents: safeCents(totals.purchase),
          creditHtCents: safeCents(totals.credits),
          knownNetHtCents: knownNet,
          netDocumentaryHtCents: totals.unknown.length ? null : knownNet,
          unknownDocumentIds: totals.unknown
        }
      })
  }
}
