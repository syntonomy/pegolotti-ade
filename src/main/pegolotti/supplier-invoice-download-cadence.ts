import {
  PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS,
  type PegolottiInvoiceCadence,
  type PegolottiInvoiceCadenceSettings,
  type PegolottiLiveSupplierId
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { SupplierDocumentOperation } from './supplier-adapter'

export type SupplierInvoiceCadencePolicy = Omit<PegolottiInvoiceCadence, 'nextDownloadAt'>
// The read a pass was doing, resumed as is after a real interruption.
export type SupplierPassOperation = SupplierDocumentOperation | 'collection'
export type SupplierDeferredPass = { dueAt: string; operation: SupplierPassOperation }

export function initializeSupplierInvoiceCadenceSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierInvoiceDownloadCadence (
      supplierId TEXT PRIMARY KEY REFERENCES suppliers(id),
      intervalSeconds INTEGER,
      maxPerHour INTEGER,
      lastAttemptAt INTEGER,
      pausedUntil INTEGER,
      activeToken TEXT,
      activeUntil INTEGER,
      deferredAt INTEGER
    );
    CREATE TABLE IF NOT EXISTS supplierInvoiceDownloadAttempts (
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      startedAt INTEGER NOT NULL,
      token TEXT NOT NULL UNIQUE,
      finished INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (supplierId, startedAt)
    );
    CREATE TABLE IF NOT EXISTS supplierInvoiceUnavailableFiles (
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      documentId TEXT NOT NULL,
      retryAt INTEGER NOT NULL,
      PRIMARY KEY (supplierId, documentId)
    );
  `)
  const columns = db.prepare('PRAGMA table_info(supplierInvoiceDownloadCadence)').all()
  const has = (column: string) => columns.some(({ name }) => name === column)
  const migrations = [
    !has('deferredAt') &&
      `ALTER TABLE supplierInvoiceDownloadCadence ADD COLUMN deferredAt INTEGER;
      -- Suppliers left partial by a download in their last run predate the marker: resume once.
      UPDATE supplierInvoiceDownloadCadence SET deferredAt = lastAttemptAt
      WHERE lastAttemptAt >= (
        SELECT (julianday(MAX(startedAt)) - 2440587.5) * 86400000 FROM supplierRuns
        WHERE supplierRuns.supplierId = supplierInvoiceDownloadCadence.supplierId
      ) AND EXISTS (
        SELECT 1 FROM suppliers
        WHERE suppliers.id = supplierInvoiceDownloadCadence.supplierId AND status = 'partial'
      );`,
    !has('deferredOperation') &&
      `ALTER TABLE supplierInvoiceDownloadCadence ADD COLUMN deferredOperation TEXT;
      ALTER TABLE supplierInvoiceDownloadCadence ADD COLUMN deferredRetryAt INTEGER;`,
    !has('deferredPauses') &&
      `ALTER TABLE supplierInvoiceDownloadCadence ADD COLUMN deferredPauses INTEGER NOT NULL DEFAULT 0;
      -- The old form saved its 120 s default with the hourly cap: fall back to the new default.
      UPDATE supplierInvoiceDownloadCadence SET intervalSeconds = NULL
      WHERE intervalSeconds = 120 AND maxPerHour IS NOT NULL;`,
    !has('portalWaitUntil') &&
      'ALTER TABLE supplierInvoiceDownloadCadence ADD COLUMN portalWaitUntil INTEGER;'
  ].filter(Boolean)
  if (migrations.length) {
    // One transaction, so a crash never leaves a column whose companion migration was skipped.
    transaction(db, 'BEGIN IMMEDIATE', () => db.exec(migrations.join('\n')))
  }
}

function transaction<T>(db: Database, mode: 'BEGIN' | 'BEGIN IMMEDIATE', work: () => T): T {
  db.exec(mode)
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  }
}

function readCadence(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  now: number
): PegolottiInvoiceCadence {
  const state = db
    .prepare('SELECT intervalSeconds FROM supplierInvoiceDownloadCadence WHERE supplierId = ?')
    .get(supplierId)
  const resume = deferredPasses(db, supplierId).get(supplierId)
  return {
    intervalSeconds: Math.min(
      PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS,
      Math.max(
        policy.minimumIntervalSeconds,
        typeof state?.intervalSeconds === 'number' ? state.intervalSeconds : policy.intervalSeconds
      )
    ),
    minimumIntervalSeconds: policy.minimumIntervalSeconds,
    nextDownloadAt: resume && Date.parse(resume.dueAt) > now ? resume.dueAt : null
  }
}

export function readSupplierInvoiceCadence(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  now = Date.now()
): PegolottiInvoiceCadence {
  return transaction(db, 'BEGIN', () => readCadence(db, supplierId, policy, now))
}

export function setSupplierInvoiceCadence(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  { intervalSeconds }: PegolottiInvoiceCadenceSettings,
  now = Date.now()
): PegolottiInvoiceCadence {
  if (
    !Number.isSafeInteger(intervalSeconds) ||
    intervalSeconds < policy.minimumIntervalSeconds ||
    intervalSeconds > PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS
  ) {
    throw new Error('La cadence dépasse les limites autorisées pour ce fournisseur.')
  }
  return transaction(db, 'BEGIN IMMEDIATE', () => {
    db.prepare(`
      INSERT INTO supplierInvoiceDownloadCadence (supplierId, intervalSeconds) VALUES (?, ?)
      ON CONFLICT(supplierId) DO UPDATE SET intervalSeconds = excluded.intervalSeconds
    `).run(supplierId, intervalSeconds)
    return readCadence(db, supplierId, policy, now)
  })
}

const firstResumeDelayMs = 15 * 60_000
const maxResumeDelayMs = 6 * 60 * 60_000

function resumeDelayMs(pauses: number): number {
  return Math.min(maxResumeDelayMs, firstResumeDelayMs * 2 ** Math.min(pauses, 10))
}

// Markers recorded before operations were kept come from deferred invoice downloads.
function storedOperation(value: unknown): SupplierPassOperation {
  return value === 'orders' || value === 'collection' ? value : 'invoice-list'
}

// Stays recorded while the pass runs, so a pass cut short by closing the app resumes.
// Returns the portal's unexpired wait instead, keeping the marker due for the paused operation.
export function beginSupplierPortalPass(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  operation: SupplierPassOperation,
  now = Date.now()
): string | null {
  return transaction(db, 'BEGIN IMMEDIATE', () => {
    const marker = db
      .prepare(`
        SELECT deferredAt, deferredOperation, deferredRetryAt, deferredPauses
        FROM supplierInvoiceDownloadCadence WHERE supplierId = ?
      `)
      .get(supplierId)
    const pending = typeof marker?.deferredAt === 'number'
    // A pass started while another read is still owed resumes both.
    const resumed =
      pending && storedOperation(marker.deferredOperation) !== operation ? 'collection' : operation
    const retryAt = marker?.deferredRetryAt
    if (typeof retryAt === 'number' && retryAt > now) {
      db.prepare(`
        UPDATE supplierInvoiceDownloadCadence SET deferredAt = ?, deferredOperation = ?
        WHERE supplierId = ?
      `).run(now, resumed, supplierId)
      return new Date(retryAt).toISOString()
    }
    // Resuming an interrupted pass counts, so passes cut short again and again back off.
    const pauses =
      (typeof marker?.deferredPauses === 'number' ? marker.deferredPauses : 0) +
      Number(pending && typeof retryAt !== 'number')
    db.prepare(`
      INSERT INTO supplierInvoiceDownloadCadence
        (supplierId, deferredAt, deferredOperation, deferredPauses)
      VALUES (?, ?, ?, ?) ON CONFLICT(supplierId) DO UPDATE SET
        deferredAt = excluded.deferredAt, deferredOperation = excluded.deferredOperation,
        deferredRetryAt = NULL, deferredPauses = excluded.deferredPauses
    `).run(supplierId, now, resumed, pauses)
    return null
  })
}

// A finished pass clears its marker; a paused one keeps it, and repeated pauses wait longer each time.
export function endSupplierPortalPass(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  retryAt: string | null,
  now = Date.now()
): void {
  if (retryAt === null) {
    db.prepare(`
      UPDATE supplierInvoiceDownloadCadence
      SET deferredAt = NULL, deferredRetryAt = NULL, deferredPauses = 0
      WHERE supplierId = ?
    `).run(supplierId)
    return
  }
  transaction(db, 'BEGIN IMMEDIATE', () => {
    const pauses = db
      .prepare('SELECT deferredPauses FROM supplierInvoiceDownloadCadence WHERE supplierId = ?')
      .get(supplierId)?.deferredPauses
    const previous = typeof pauses === 'number' ? pauses : 0
    const backoff = resumeDelayMs(previous)
    db.prepare(`
      UPDATE supplierInvoiceDownloadCadence SET deferredRetryAt = ?, deferredPauses = ?
      WHERE supplierId = ?
    `).run(Math.max(Date.parse(retryAt), now + backoff), previous + 1, supplierId)
  })
}

function deferredPasses(
  db: Database,
  supplierId?: PegolottiLiveSupplierId
): Map<PegolottiLiveSupplierId, SupplierDeferredPass> {
  const rows = db
    .prepare(`
      SELECT cadence.supplierId, cadence.deferredAt, cadence.deferredOperation,
        cadence.deferredRetryAt, cadence.deferredPauses, (
          SELECT startedAt FROM supplierRuns WHERE supplierId = cadence.supplierId
          ORDER BY startedAt DESC LIMIT 1
        ) AS lastRunAt
      FROM supplierInvoiceDownloadCadence cadence
      JOIN suppliers ON suppliers.id = cadence.supplierId
        AND suppliers.status IN ('partial', 'failed')
      WHERE cadence.deferredAt IS NOT NULL AND (? IS NULL OR cadence.supplierId = ?)
    `)
    .all(supplierId ?? null, supplierId ?? null)
  const passes = new Map<PegolottiLiveSupplierId, SupplierDeferredPass>()
  for (const state of rows) {
    if (
      typeof state.deferredAt !== 'number' ||
      (typeof state.lastRunAt === 'string' && Date.parse(state.lastRunAt) > state.deferredAt)
    ) {
      continue
    }
    const pauses = typeof state.deferredPauses === 'number' ? state.deferredPauses : 0
    // A first interruption (an app close) resumes at once; repeated ones wait longer each time.
    const interruptedWait =
      typeof state.deferredRetryAt === 'number' || pauses === 0 ? 0 : resumeDelayMs(pauses - 1)
    passes.set(String(state.supplierId), {
      // A due marker keeps its time so the monitor sees a fixed, already-past deadline.
      dueAt: new Date(
        Math.max(
          state.deferredAt + interruptedWait,
          typeof state.deferredRetryAt === 'number' ? state.deferredRetryAt : 0
        )
      ).toISOString(),
      operation: storedOperation(state.deferredOperation)
    })
  }
  return passes
}

// Due once the portal's wait ends, until a later run starts or the supplier is neither partial nor failed.
// One read for every supplier, so the monitor does not query each one.
export function deferredSupplierPassesDue(db: Database): [string, SupplierDeferredPass][] {
  return transaction(db, 'BEGIN', () => [...deferredPasses(db)])
}

// The portal's own wait outlives a restart and holds every caller; a paused pass's resume date only holds background passes.
export function readSupplierPortalWait(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  background: boolean,
  now = Date.now()
): { portalUntil: number | null; passUntil: number | null } {
  const row = db
    .prepare(
      'SELECT portalWaitUntil, deferredRetryAt FROM supplierInvoiceDownloadCadence WHERE supplierId = ?'
    )
    .get(supplierId)
  const future = (value: unknown): number | null =>
    typeof value === 'number' && value > now ? value : null
  return {
    portalUntil: future(row?.portalWaitUntil),
    passUntil: background ? future(row?.deferredRetryAt) : null
  }
}

export function recordSupplierPortalWait(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  until: number
): void {
  db.prepare(`
    INSERT INTO supplierInvoiceDownloadCadence (supplierId, portalWaitUntil) VALUES (?, ?)
    ON CONFLICT(supplierId) DO UPDATE SET
      portalWaitUntil = MAX(coalesce(portalWaitUntil, 0), excluded.portalWaitUntil)
  `).run(supplierId, until)
}
