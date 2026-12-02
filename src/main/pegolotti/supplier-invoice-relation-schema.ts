import type Database from '../sqlite/sync-database'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'

export function initializeSupplierInvoiceRelations(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierInvoiceAnalysisRevisions (
      invoiceId TEXT PRIMARY KEY REFERENCES invoices(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL CHECK(revision > 0)
    );
    CREATE TABLE IF NOT EXISTS supplierInvoiceOrderDecisions (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      invoiceId TEXT NOT NULL,
      accountKey TEXT NOT NULL,
      orderId TEXT NOT NULL,
      reference TEXT NOT NULL,
      proof TEXT NOT NULL,
      reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 2000),
      confirmedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS supplierInvoiceOrderDecisionHistory
      ON supplierInvoiceOrderDecisions(invoiceId, accountKey, sequence DESC);
    CREATE TABLE IF NOT EXISTS supplierInvoiceRelationEvents (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      commandId TEXT NOT NULL UNIQUE,
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      accountKey TEXT,
      sourceId TEXT NOT NULL REFERENCES invoices(id),
      targetId TEXT NOT NULL REFERENCES invoices(id),
      kind TEXT NOT NULL CHECK(kind IN ('replacement', 'credit')),
      action TEXT NOT NULL CHECK(action IN ('attach', 'withdraw')),
      expectedEvent INTEGER REFERENCES supplierInvoiceRelationEvents(sequence),
      sourceHash TEXT NOT NULL,
      sourceRevision INTEGER NOT NULL,
      targetHash TEXT NOT NULL,
      targetRevision INTEGER NOT NULL,
      evidence TEXT NOT NULL CHECK(length(trim(evidence)) >= 3),
      fingerprint TEXT NOT NULL,
      confirmedAt TEXT NOT NULL,
      CHECK(sourceId <> targetId)
    );
    CREATE INDEX IF NOT EXISTS supplierInvoiceRelationSource
      ON supplierInvoiceRelationEvents(supplierId, sourceId, kind, sequence DESC);
    CREATE INDEX IF NOT EXISTS supplierInvoiceRelationTarget
      ON supplierInvoiceRelationEvents(supplierId, targetId, kind, sequence DESC);
    CREATE VIEW IF NOT EXISTS supplierInvoiceRelationHeads AS
      SELECT event.* FROM supplierInvoiceRelationEvents AS event
      WHERE NOT EXISTS (
        SELECT 1 FROM supplierInvoiceRelationEvents AS later
        WHERE later.supplierId = event.supplierId AND later.sourceId = event.sourceId
          AND later.kind = event.kind AND later.sequence > event.sequence
      );
    CREATE VIEW IF NOT EXISTS supplierInvoiceRelationEdges AS
      SELECT event.*, CASE WHEN
        (event.accountKey IS NULL OR account.accountKey = event.accountKey)
        AND coalesce(sourceRevision.revision, 0) = event.sourceRevision
        AND coalesce(targetRevision.revision, 0) = event.targetRevision
        THEN 1 ELSE 0 END AS fresh
      FROM supplierInvoiceRelationHeads AS event
      LEFT JOIN supplierAccounts AS account ON account.supplierId = event.supplierId
      LEFT JOIN supplierInvoiceAnalysisRevisions AS sourceRevision ON sourceRevision.invoiceId = event.sourceId
      LEFT JOIN supplierInvoiceAnalysisRevisions AS targetRevision ON targetRevision.invoiceId = event.targetId
      WHERE event.action = 'attach';
    CREATE VIEW IF NOT EXISTS supplierInvoiceBlockedReplacements AS
      WITH RECURSIVE blocked(supplierId, invoiceId) AS (
        SELECT supplierId, sourceId FROM supplierInvoiceRelationEdges WHERE kind = 'replacement' AND fresh = 0
        UNION
        SELECT supplierId, targetId FROM supplierInvoiceRelationEdges WHERE kind = 'replacement' AND fresh = 0
        UNION
        SELECT edge.supplierId, CASE WHEN edge.sourceId = blocked.invoiceId THEN edge.targetId ELSE edge.sourceId END
        FROM blocked JOIN supplierInvoiceRelationEdges AS edge ON edge.supplierId = blocked.supplierId
          AND edge.kind = 'replacement' AND (edge.sourceId = blocked.invoiceId OR edge.targetId = blocked.invoiceId)
      ) SELECT supplierId, invoiceId FROM blocked;
    CREATE VIEW IF NOT EXISTS supplierInvoiceInactiveDocuments AS
      SELECT supplierId, invoiceId, 'document-changed' AS reason FROM supplierInvoiceBlockedReplacements
      UNION ALL
      SELECT edge.supplierId, edge.targetId, 'replaced' FROM supplierInvoiceRelationEdges AS edge
      WHERE edge.kind = 'replacement' AND NOT EXISTS (
        SELECT 1 FROM supplierInvoiceBlockedReplacements AS blocked
        WHERE blocked.supplierId = edge.supplierId AND blocked.invoiceId = edge.targetId
      );
    CREATE VIEW IF NOT EXISTS supplierInvoiceActiveCredits AS
      SELECT credit.supplierId, credit.sourceId AS invoiceId, credit.targetId
      FROM supplierInvoiceRelationEdges AS credit
      WHERE credit.kind = 'credit' AND credit.fresh = 1
        AND NOT EXISTS (
          SELECT 1 FROM supplierInvoiceInactiveDocuments AS inactive
          WHERE inactive.supplierId = credit.supplierId
            AND inactive.invoiceId IN (credit.sourceId, credit.targetId)
        );
    CREATE TRIGGER IF NOT EXISTS supplierInvoiceRelationEventsKeepUpdate
      BEFORE UPDATE ON supplierInvoiceRelationEvents BEGIN SELECT RAISE(ABORT, 'invoice_relation_append_only'); END;
    CREATE TRIGGER IF NOT EXISTS supplierInvoiceRelationEventsKeepDelete
      BEFORE DELETE ON supplierInvoiceRelationEvents BEGIN SELECT RAISE(ABORT, 'invoice_relation_append_only'); END;
    CREATE TRIGGER IF NOT EXISTS supplierInvoiceRelationKeepOriginal
      BEFORE UPDATE OF pdf, id, supplierId ON invoices
      WHEN (NEW.pdf IS NOT OLD.pdf OR NEW.id IS NOT OLD.id OR NEW.supplierId IS NOT OLD.supplierId)
        AND EXISTS(SELECT 1 FROM supplierInvoiceRelationEvents WHERE sourceId = OLD.id OR targetId = OLD.id)
    BEGIN SELECT RAISE(ABORT, 'invoice_relation_original_required'); END;
    CREATE TRIGGER IF NOT EXISTS supplierInvoiceRelationKeepDeletedOriginal
      BEFORE DELETE ON invoices
      WHEN EXISTS(SELECT 1 FROM supplierInvoiceRelationEvents WHERE sourceId = OLD.id OR targetId = OLD.id)
    BEGIN SELECT RAISE(ABORT, 'invoice_relation_original_required'); END;
  `)
}

export function initializeSupplierInvoiceRelationAnalysisPins(db: Database): void {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS supplierInvoiceAnalysisRevisionInserted
      AFTER INSERT ON supplierInvoiceAnalyses
      WHEN EXISTS(SELECT 1 FROM invoices WHERE id = NEW.invoiceId AND supplierId = NEW.supplierId)
    BEGIN
      INSERT INTO supplierInvoiceAnalysisRevisions VALUES (NEW.invoiceId, 1)
        ON CONFLICT(invoiceId) DO UPDATE SET revision = revision + 1;
    END;
    CREATE TRIGGER IF NOT EXISTS supplierInvoiceAnalysisRevisionUpdated
      AFTER UPDATE ON supplierInvoiceAnalyses
      WHEN (OLD.result IS NOT NEW.result OR OLD.status IS NOT NEW.status
        OR OLD.parserVersion IS NOT NEW.parserVersion OR OLD.parserProfile IS NOT NEW.parserProfile)
        AND EXISTS(SELECT 1 FROM invoices WHERE id = NEW.invoiceId AND supplierId = NEW.supplierId)
    BEGIN
      INSERT INTO supplierInvoiceAnalysisRevisions VALUES (NEW.invoiceId, 1)
        ON CONFLICT(invoiceId) DO UPDATE SET revision = revision + 1;
    END;
    CREATE TRIGGER IF NOT EXISTS supplierInvoiceAnalysisRevisionDeleted
      AFTER DELETE ON supplierInvoiceAnalyses
      WHEN EXISTS(SELECT 1 FROM invoices WHERE id = OLD.invoiceId AND supplierId = OLD.supplierId)
    BEGIN
      INSERT INTO supplierInvoiceAnalysisRevisions VALUES (OLD.invoiceId, 1)
        ON CONFLICT(invoiceId) DO UPDATE SET revision = revision + 1;
    END;
  `)
}

export function assertSupplierInvoiceReplacementChain(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  sourceId: string,
  targetId: string
): void {
  const conflict = db
    .prepare(`
    WITH RECURSIVE ancestors(invoiceId) AS (
      SELECT ? UNION
      SELECT edge.targetId FROM ancestors
      JOIN supplierInvoiceRelationEdges AS edge ON edge.sourceId = ancestors.invoiceId
      WHERE edge.supplierId = ? AND edge.kind = 'replacement' AND edge.sourceId <> ?
    ) SELECT 1 FROM ancestors WHERE invoiceId = ?
    UNION ALL
    SELECT 1 FROM supplierInvoiceRelationEdges
    WHERE supplierId = ? AND kind = 'replacement' AND targetId = ? AND sourceId <> ?
  `)
    .get(targetId, supplierId, sourceId, sourceId, supplierId, targetId, sourceId)
  if (conflict) {
    throw new Error('Ce rattachement crée un doublon ou une boucle dans les rectificatifs.')
  }
}
