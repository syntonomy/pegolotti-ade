import { randomUUID } from 'node:crypto'
import { parseRetryAfterHeaderMs } from '../../shared/network/retry-after-header'
import {
  PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS,
  type PegolottiInvoiceCadence,
  type PegolottiInvoiceCadenceSettings,
  type PegolottiLiveSupplierId
} from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'

const hourMs = 60 * 60 * 1_000
const requestLeaseMs = 60_000
const maxDateMs = 8_640_000_000_000_000

export type SupplierInvoiceCadencePolicy = Omit<PegolottiInvoiceCadence, 'nextDownloadAt'> & {
  temporaryBackfill?: true
}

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
      activeUntil INTEGER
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

function nextCadence(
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
    !policy.temporaryBackfill && typeof state?.intervalSeconds === 'number'
      ? state.intervalSeconds
      : policy.intervalSeconds
  )
  const maxPerHour = Math.min(
    policy.maximumPerHour,
    !policy.temporaryBackfill && typeof state?.maxPerHour === 'number'
      ? state.maxPerHour
      : policy.maxPerHour
  )
  const hourlyAttempt = db
    .prepare(`
      SELECT startedAt FROM supplierInvoiceDownloadAttempts
      WHERE supplierId = ? AND startedAt > ?
      ORDER BY startedAt DESC LIMIT 1 OFFSET ?
    `)
    .get(supplierId, now - hourMs, maxPerHour - 1)
  const pausedUntil = typeof state?.pausedUntil === 'number' ? state.pausedUntil : now
  const next = Math.max(
    now,
    pausedUntil,
    typeof state?.activeUntil === 'number' ? state.activeUntil : now,
    typeof state?.lastAttemptAt === 'number' ? state.lastAttemptAt + intervalSeconds * 1_000 : now,
    typeof hourlyAttempt?.startedAt === 'number' ? hourlyAttempt.startedAt + hourMs : now
  )
  return {
    cadence: {
      intervalSeconds,
      maxPerHour,
      minimumIntervalSeconds: policy.minimumIntervalSeconds,
      maximumPerHour: policy.maximumPerHour,
      nextDownloadAt: next > now ? new Date(Math.min(maxDateMs, next)).toISOString() : null
    },
    portalPauseUntil:
      pausedUntil > now ? new Date(Math.min(maxDateMs, pausedUntil)).toISOString() : null
  }
}

export function readSupplierInvoiceCadence(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  now = Date.now()
): PegolottiInvoiceCadence {
  return transaction(db, 'BEGIN', () => nextCadence(db, supplierId, policy, now).cadence)
}

export function readSupplierInvoiceBackfillCadence(
  db: Database,
  policy: SupplierInvoiceCadencePolicy & { temporaryBackfill: true },
  now = Date.now()
) {
  return transaction(db, 'BEGIN', () => {
    const { cadence, portalPauseUntil } = nextCadence(db, 'metro', policy, now)
    return { ...cadence, portalPauseUntil }
  })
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
    return nextCadence(db, supplierId, policy, now).cadence
  })
}

export function reserveSupplierInvoiceDownload(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  policy: SupplierInvoiceCadencePolicy,
  now = Date.now()
): SupplierInvoiceDownloadReservation {
  return transaction(db, 'BEGIN IMMEDIATE', () => {
    const { nextDownloadAt } = nextCadence(db, supplierId, policy, now).cadence
    if (nextDownloadAt) {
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
  if (wait === null && status === 503 && policy.temporaryBackfill) {
    wait = 5 * 60_000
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
        pausedUntil = MAX(COALESCE(pausedUntil, 0), ?)
      WHERE supplierId = ?
    `).run(token, token, wait ? Math.min(maxDateMs, now + wait) : 0, supplierId)
  })
}
