import { randomUUID } from 'node:crypto'
import { parseRetryAfterHeaderMs } from '../../shared/network/retry-after-header'
import {
  PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS,
  type PegolottiInvoiceCadence,
  type PegolottiInvoiceCadenceSettings,
  type PegolottiLiveSupplierId
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { supplierInvoiceInlineWaitMs } from './supplier-invoice-download-policy'

const hourMs = 60 * 60 * 1_000
const requestLeaseMs = 60_000
const maxDateMs = 8_640_000_000_000_000

export type SupplierInvoiceCadencePolicy = Omit<PegolottiInvoiceCadence, 'nextDownloadAt'>

export type SupplierInvoiceDownloadReservation =
  | { granted: true; token: string }
  | { granted: false; retryAt: string }

export type SupplierInvoiceDownloadOutcome = {
  status?: number
  retryAfter?: string | null
}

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
  if (!columns.some(({ name }) => name === 'deferredAt')) {
    db.exec(`
      ALTER TABLE supplierInvoiceDownloadCadence ADD COLUMN deferredAt INTEGER;
      -- Suppliers left partial by a download in their last run predate the marker: resume once.
      UPDATE supplierInvoiceDownloadCadence SET deferredAt = lastAttemptAt
      WHERE lastAttemptAt >= (
        SELECT (julianday(MAX(startedAt)) - 2440587.5) * 86400000 FROM supplierRuns
        WHERE supplierRuns.supplierId = supplierInvoiceDownloadCadence.supplierId
      ) AND EXISTS (
        SELECT 1 FROM suppliers
        WHERE suppliers.id = supplierInvoiceDownloadCadence.supplierId AND status = 'partial'
      );
    `)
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

function cadenceLimits(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  now: number
) {
  const state = db
    .prepare(`
      SELECT intervalSeconds, maxPerHour, lastAttemptAt, pausedUntil, activeUntil
      FROM supplierInvoiceDownloadCadence WHERE supplierId = ?
    `)
    .get(supplierId)
  const intervalSeconds = Math.max(
    policy.minimumIntervalSeconds,
    typeof state?.intervalSeconds === 'number' ? state.intervalSeconds : policy.intervalSeconds
  )
  const maxPerHour = Math.min(
    policy.maximumPerHour,
    typeof state?.maxPerHour === 'number' ? state.maxPerHour : policy.maxPerHour
  )
  const hourlyAttempt = db
    .prepare(`
      SELECT startedAt FROM supplierInvoiceDownloadAttempts
      WHERE supplierId = ? AND startedAt > ?
      ORDER BY startedAt DESC LIMIT 1 OFFSET ?
    `)
    .get(supplierId, now - hourMs, maxPerHour - 1)
  const opensAt = Math.max(
    typeof state?.pausedUntil === 'number' ? state.pausedUntil : 0,
    typeof state?.activeUntil === 'number' ? state.activeUntil : 0,
    typeof state?.lastAttemptAt === 'number' ? state.lastAttemptAt + intervalSeconds * 1_000 : 0,
    typeof hourlyAttempt?.startedAt === 'number' ? hourlyAttempt.startedAt + hourMs : 0
  )
  return { intervalSeconds, maxPerHour, opensAt: Math.min(maxDateMs, opensAt) }
}

function nextCadence(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  now: number
) {
  const { intervalSeconds, maxPerHour, opensAt } = cadenceLimits(db, supplierId, policy, now)
  return {
    intervalSeconds,
    maxPerHour,
    minimumIntervalSeconds: policy.minimumIntervalSeconds,
    maximumPerHour: policy.maximumPerHour,
    nextDownloadAt: opensAt > now ? new Date(opensAt).toISOString() : null
  }
}

export function readSupplierInvoiceCadence(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  now = Date.now()
): PegolottiInvoiceCadence {
  return transaction(db, 'BEGIN', () => nextCadence(db, supplierId, policy, now))
}

export function setSupplierInvoiceCadence(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  { intervalSeconds, maxPerHour }: PegolottiInvoiceCadenceSettings,
  now = Date.now()
): PegolottiInvoiceCadence {
  if (
    !Number.isSafeInteger(intervalSeconds) ||
    !Number.isSafeInteger(maxPerHour) ||
    intervalSeconds < policy.minimumIntervalSeconds ||
    intervalSeconds > PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS ||
    maxPerHour < 1 ||
    maxPerHour > policy.maximumPerHour
  ) {
    throw new Error('La cadence dépasse les limites autorisées pour ce fournisseur.')
  }
  return transaction(db, 'BEGIN IMMEDIATE', () => {
    db.prepare(`
      INSERT INTO supplierInvoiceDownloadCadence (supplierId, intervalSeconds, maxPerHour)
      VALUES (?, ?, ?) ON CONFLICT(supplierId) DO UPDATE SET
        intervalSeconds = excluded.intervalSeconds, maxPerHour = excluded.maxPerHour
    `).run(supplierId, intervalSeconds, maxPerHour)
    return nextCadence(db, supplierId, policy, now)
  })
}

export function reserveSupplierInvoiceDownload(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  now = Date.now()
): SupplierInvoiceDownloadReservation {
  return transaction(db, 'BEGIN IMMEDIATE', () => {
    const { nextDownloadAt } = nextCadence(db, supplierId, policy, now)
    if (nextDownloadAt) {
      if (Date.parse(nextDownloadAt) - now > supplierInvoiceInlineWaitMs) {
        db.prepare(`
          INSERT INTO supplierInvoiceDownloadCadence (supplierId, deferredAt) VALUES (?, ?)
          ON CONFLICT(supplierId) DO UPDATE SET deferredAt = excluded.deferredAt
        `).run(supplierId, now)
      }
      return { granted: false, retryAt: nextDownloadAt }
    }
    const token = randomUUID()
    db.prepare(`
      INSERT INTO supplierInvoiceDownloadCadence (supplierId, lastAttemptAt, activeToken, activeUntil)
      VALUES (?, ?, ?, ?) ON CONFLICT(supplierId) DO UPDATE SET
        lastAttemptAt = excluded.lastAttemptAt,
        activeToken = excluded.activeToken, activeUntil = excluded.activeUntil
    `).run(supplierId, now, token, now + requestLeaseMs)
    db.prepare(
      'DELETE FROM supplierInvoiceDownloadAttempts WHERE supplierId = ? AND startedAt <= ?'
    ).run(supplierId, now - hourMs)
    db.prepare(`
      INSERT INTO supplierInvoiceDownloadAttempts (supplierId, startedAt, token) VALUES (?, ?, ?)
    `).run(supplierId, now, token)
    return { granted: true, token }
  })
}

export function finishSupplierInvoiceDownload(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  token: string,
  { status, retryAfter }: SupplierInvoiceDownloadOutcome = {},
  now = Date.now()
): void {
  let wait = parseRetryAfterHeaderMs(retryAfter, maxDateMs - now, now)
  if (wait === null && (status === 429 || status === 403)) {
    wait = Math.max(hourMs, policy.minimumIntervalSeconds * 1_000)
  }
  transaction(db, 'BEGIN IMMEDIATE', () => {
    const finished = db
      .prepare(`
      UPDATE supplierInvoiceDownloadAttempts SET finished = 1
      WHERE supplierId = ? AND token = ? AND finished = 0 RETURNING startedAt
    `)
      .get(supplierId, token)
    if (!finished) {
      return
    }
    db.prepare(`
      UPDATE supplierInvoiceDownloadCadence SET
        activeUntil = CASE WHEN activeToken = ? THEN NULL ELSE activeUntil END,
        activeToken = CASE WHEN activeToken = ? THEN NULL ELSE activeToken END,
        pausedUntil = MAX(COALESCE(pausedUntil, 0), ?),
        deferredAt = CASE WHEN ? THEN ? ELSE deferredAt END
      WHERE supplierId = ?
    `).run(
      token,
      token,
      wait ? Math.min(maxDateMs, now + wait) : 0,
      Number(Boolean(wait)),
      now,
      supplierId
    )
  })
}

// Due once the cadence reopens, until a later run starts or the supplier leaves `partial`.
// An open slot keeps its opening time so the monitor sees a fixed, already-past deadline.
export function deferredSupplierInvoicesDueAt(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  now = Date.now()
): string | null {
  return transaction(db, 'BEGIN', () => {
    const state = db
      .prepare(`
        SELECT cadence.deferredAt, (
          SELECT startedAt FROM supplierRuns WHERE supplierId = cadence.supplierId
          ORDER BY startedAt DESC LIMIT 1
        ) AS lastRunAt
        FROM supplierInvoiceDownloadCadence cadence
        JOIN suppliers ON suppliers.id = cadence.supplierId AND suppliers.status = 'partial'
        WHERE cadence.supplierId = ?
      `)
      .get(supplierId)
    if (
      typeof state?.deferredAt !== 'number' ||
      (typeof state.lastRunAt === 'string' && Date.parse(state.lastRunAt) > state.deferredAt)
    ) {
      return null
    }
    const { opensAt } = cadenceLimits(db, supplierId, policy, now)
    return new Date(Math.max(state.deferredAt, opensAt)).toISOString()
  })
}
