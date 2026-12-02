import { z } from 'zod'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type Database from '../sqlite/sync-database'
import type {
  SupplierOrderCatalogueCase,
  SupplierOrderCatalogueCaseRef
} from './supplier-order-catalogue-cases'

export const supplierOrderCatalogueInsufficientEvidenceSchema = z.strictObject({
  kind: z.literal('insufficient-evidence'),
  reason: z.string().trim().min(10).max(500)
})

export const supplierOrderCatalogueCaseResultSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('proposal'),
    proposalUid: z.string().regex(/^pegolotti-product-[a-f0-9]{64}$/),
    proposalRevision: z.int().positive(),
    nativeItemVersion: z.int().positive()
  }),
  supplierOrderCatalogueInsufficientEvidenceSchema
])

export type SupplierOrderCatalogueCaseResult = z.infer<
  typeof supplierOrderCatalogueCaseResultSchema
>

export type SupplierOrderCatalogueCaseReceipt = SupplierOrderCatalogueCaseRef & {
  botId: string
  result: SupplierOrderCatalogueCaseResult
  recordedAt: string
}

export type RecordSupplierOrderCatalogueCaseResult =
  | { status: 'recorded' | 'replayed'; receipt: SupplierOrderCatalogueCaseReceipt }
  | { status: 'case-unavailable' | 'result-conflict' | 'proposal-unconfirmed' }

export function initializeSupplierOrderCatalogueCaseResults(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierOrderCatalogueCaseResults (
      supplierId TEXT NOT NULL,
      caseId TEXT NOT NULL,
      evidenceRevision TEXT NOT NULL,
      botId TEXT NOT NULL,
      result TEXT NOT NULL CHECK(json_valid(result)),
      recordedAt TEXT NOT NULL,
      PRIMARY KEY (supplierId, caseId, evidenceRevision),
      FOREIGN KEY (supplierId, caseId) REFERENCES supplierOrderCatalogueCases (supplierId, caseId) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS supplierOrderCataloguePendingCases
      ON supplierOrderCatalogueCases (caseId, supplierId, evidenceRevision) WHERE current = 1;
  `)
}

export function readPendingCaseRefs(
  db: Database,
  suppliers: readonly PegolottiLiveSupplierId[],
  limit: number,
  after: string | null,
  unreserved = false
): SupplierOrderCatalogueCaseRef[] {
  const parameters = suppliers.map(() => '?').join(', ')
  return db
    .prepare(`SELECT entry.supplierId, entry.caseId, entry.evidenceRevision
      FROM supplierOrderCatalogueCases AS entry
      JOIN supplierCatalogueImports AS catalogue ON catalogue.supplierId = entry.supplierId
      LEFT JOIN supplierOrderCatalogueCaseResults AS result ON result.supplierId = entry.supplierId
        AND result.caseId = entry.caseId AND result.evidenceRevision = entry.evidenceRevision
      WHERE entry.current = 1 AND result.caseId IS NULL AND catalogue.status IN ('complete', 'partial')
        AND entry.supplierId IN (${parameters}) AND entry.caseId > ?
        ${
          unreserved
            ? `AND NOT EXISTS (SELECT 1 FROM supplierOrderCatalogueCaseDeliveries AS delivery
          WHERE delivery.supplierId = entry.supplierId AND delivery.caseId = entry.caseId
            AND delivery.evidenceRevision = entry.evidenceRevision)`
            : ''
        }
      ORDER BY entry.caseId LIMIT ?`)
    .all(...suppliers, after ?? '', limit)
    .map((row) => ({
      supplierId: pegolottiLiveSupplierIdSchema.parse(row.supplierId),
      caseId: String(row.caseId),
      evidenceRevision: String(row.evidenceRevision)
    }))
}

export function readSupplierOrderCatalogueCaseReceipt(
  db: Database,
  ref: SupplierOrderCatalogueCaseRef
): SupplierOrderCatalogueCaseReceipt | null {
  const { supplierId, caseId, evidenceRevision } = ref
  const row = db
    .prepare(`SELECT botId, result, recordedAt FROM supplierOrderCatalogueCaseResults
      WHERE supplierId = ? AND caseId = ? AND evidenceRevision = ?`)
    .get(supplierId, caseId, evidenceRevision)
  return row
    ? {
        ...ref,
        botId: String(row.botId),
        result: supplierOrderCatalogueCaseResultSchema.parse(JSON.parse(String(row.result))),
        recordedAt: String(row.recordedAt)
      }
    : null
}

function confirmedProposal(
  db: Database,
  current: SupplierOrderCatalogueCase,
  botId: string,
  result: Extract<SupplierOrderCatalogueCaseResult, { kind: 'proposal' }>
): boolean {
  if (!current.articleId || !current.candidates.length) {
    return false
  }
  const candidates = current.candidates.map(({ productId }) => productId)
  const parameters = candidates.map(() => '?').join(', ')
  return Boolean(
    db
      .prepare(`SELECT 1 FROM restaurantProductProposalSets AS proposal
        JOIN restaurantProductProposalCandidates AS candidate
          ON candidate.uid = proposal.uid AND candidate.revision = proposal.revision
        WHERE proposal.uid = ? AND proposal.revision = ? AND proposal.nativeVersion = ?
          AND proposal.botId = ? AND proposal.productId = ? AND candidate.supplierId = ?
          AND candidate.supplierProductId IN (${parameters}) LIMIT 1`)
      .get(
        result.proposalUid,
        result.proposalRevision,
        result.nativeItemVersion,
        botId,
        current.articleId,
        current.supplierId,
        ...candidates
      )
  )
}

export function persistSupplierOrderCatalogueCaseResult(
  db: Database,
  ref: SupplierOrderCatalogueCaseRef,
  current: SupplierOrderCatalogueCase,
  botId: string,
  input: SupplierOrderCatalogueCaseResult
): RecordSupplierOrderCatalogueCaseResult {
  if (!botId.trim() || botId.length > 128) {
    throw new Error('Identité de l’agent Produits invalide.')
  }
  const result = supplierOrderCatalogueCaseResultSchema.parse(input)
  const saved = readSupplierOrderCatalogueCaseReceipt(db, ref)
  if (saved) {
    return saved.botId === botId && JSON.stringify(saved.result) === JSON.stringify(result)
      ? { status: 'replayed', receipt: saved }
      : { status: 'result-conflict' }
  }
  if (result.kind === 'proposal' && !confirmedProposal(db, current, botId, result)) {
    return { status: 'proposal-unconfirmed' }
  }
  const recordedAt = new Date().toISOString()
  db.prepare(`INSERT INTO supplierOrderCatalogueCaseResults
    (supplierId, caseId, evidenceRevision, botId, result, recordedAt) VALUES (?, ?, ?, ?, ?, ?)`).run(
    ref.supplierId,
    ref.caseId,
    ref.evidenceRevision,
    botId,
    JSON.stringify(result),
    recordedAt
  )
  return { status: 'recorded', receipt: { ...ref, botId, result, recordedAt } }
}
