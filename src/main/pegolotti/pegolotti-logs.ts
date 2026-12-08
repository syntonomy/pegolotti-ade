import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  PEGOLOTTI_LOG_CATEGORIES,
  PEGOLOTTI_LOG_PAGE_SIZE,
  type PegolottiLog,
  type PegolottiLogFilters,
  type PegolottiLogPage,
  type PegolottiMaintenanceCoordinator,
  type PegolottiMaintenanceSettings
} from '../../shared/pegolotti-logs'
import type { PegolottiConnectorId, PegolottiSupplierId } from '../../shared/pegolotti'
import { pegolottiConnectorIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import {
  pegolottiConnectorReviewProvenanceSchema,
  type PegolottiConnectorReviewNativeOrigin
} from '../../shared/pegolotti-connector-review'
import { pegolottiInvoiceReviewTargetSchema } from '../../shared/pegolotti-invoice-review'
import type Database from '../sqlite/sync-database'
import {
  initializeMaintenanceDeliveryJournal,
  MaintenanceDeliveryJournal
} from './maintenance-delivery-journal'
import { readMaintenanceMetrics, type FinishedMaintenanceAttempt } from './maintenance-metrics'
import { validateMetroInvoiceShape } from './metro-invoice-shape'
import { readPegolottiLog as readLog } from './pegolotti-log-row'

export type PegolottiLogEvent = Pick<PegolottiLog, 'code' | 'operation'> & {
  supplierId?: PegolottiSupplierId
  runId?: string
  retryAt?: string
  httpStatus?: number
  occurrences?: number
  invoiceId?: string
  metroInvoiceShape?: PegolottiLog['metroInvoiceShape']
  connectorReview?: PegolottiLog['connectorReview']
}

export type PegolottiLogReporter = (event: PegolottiLogEvent) => void

export class PegolottiLogStore {
  private readonly path: string
  private initialized = false
  readonly maintenanceDelivery = new MaintenanceDeliveryJournal((read) => this.withDatabase(read))

  constructor(
    private readonly root: string,
    private readonly build: string,
    private readonly onChange?: (log: PegolottiLog) => void
  ) {
    this.path = join(root, 'maintenance.sqlite3')
  }

  report = (event: PegolottiLogEvent): void => {
    try {
      const log = this.record(event)
      this.onChange?.(log)
    } catch {
      console.warn('[pegolotti] Le journal local n’a pas pu enregistrer un événement.')
    }
  }

  recordConnectorReview(input: {
    supplierId: PegolottiConnectorId
    reason: string
    replacesDispatchId: string
    origin?: PegolottiConnectorReviewNativeOrigin
  }): PegolottiLog {
    const supplierId = pegolottiConnectorIdSchema.parse(input.supplierId)
    const connectorReview = pegolottiConnectorReviewProvenanceSchema.parse({
      id: randomUUID(),
      ...(input.origin ?? { source: 'user' }),
      reason: input.reason,
      replacesDispatchId: input.replacesDispatchId
    })
    return this.record({
      supplierId,
      operation: 'catalogue',
      code: 'incompatible-response',
      connectorReview
    })
  }

  incidentIds(): string[] {
    return this.withDatabase((db) =>
      db
        .prepare("SELECT id FROM pegolottiLogs WHERE category = 'incident'")
        .all()
        .map(({ id }) => String(id))
    )
  }

  get(id: string): PegolottiLog | null {
    return this.withDatabase((db) => {
      const row = db.prepare('SELECT * FROM pegolottiLogs WHERE id = ?').get(id)
      return row ? readLog(row) : null
    })
  }

  maintenanceMetrics(
    profileId: string,
    filters: PegolottiLogFilters,
    readAttempt: ((incidentId: string) => FinishedMaintenanceAttempt | null) | null
  ) {
    return this.withDatabase((db) =>
      readMaintenanceMetrics(db, profileId, this.build, filters, readAttempt)
    )
  }

  maintenance(): PegolottiMaintenanceSettings {
    return this.withDatabase((db) => {
      const row = db
        .prepare(
          'SELECT sessionId, workspaceId, runId, automaticSince FROM pegolottiMaintenance WHERE id = 1'
        )
        .get()
      return {
        coordinator:
          typeof row?.sessionId === 'string' &&
          typeof row.workspaceId === 'string' &&
          typeof row.runId === 'string'
            ? { sessionId: row.sessionId, workspaceId: row.workspaceId, runId: row.runId }
            : null,
        automaticSince: typeof row?.automaticSince === 'string' ? row.automaticSince : null
      }
    })
  }

  saveMaintenance(
    coordinator: PegolottiMaintenanceCoordinator,
    automaticSince: string | null
  ): void {
    this.withDatabase((db) => {
      db.prepare(`
        INSERT INTO pegolottiMaintenance(id, sessionId, workspaceId, runId, automaticSince)
        VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
        sessionId = excluded.sessionId, workspaceId = excluded.workspaceId,
        runId = excluded.runId, automaticSince = excluded.automaticSince
      `).run(coordinator.sessionId, coordinator.workspaceId, coordinator.runId, automaticSince)
    })
  }

  automaticIncidents(since: string): PegolottiLog[] {
    return this.withDatabase((db) =>
      db
        .prepare(`
      SELECT * FROM pegolottiLogs WHERE category = 'incident' AND lastAt >= ?
        AND code <> 'pagination-inconsistent'
        AND (code <> 'incompatible-response' OR httpStatus = 0 OR httpStatus BETWEEN 200 AND 299)
      ORDER BY lastAt ASC, id ASC
    `)
        .all(since)
        .map(readLog)
    )
  }

  connectorDocumentIncidents(): PegolottiLog[] {
    return this.withDatabase((db) =>
      db
        .prepare(`
        SELECT * FROM (
          SELECT *, ROW_NUMBER() OVER (
            PARTITION BY supplierId, operation ORDER BY lastAt DESC, id DESC
          ) AS rank
          FROM pegolottiLogs
          WHERE supplierId LIKE 'connector-%' AND operation IN ('orders', 'invoice-list')
            AND category = 'incident' AND code = 'incompatible-response'
            AND (httpStatus = 0 OR httpStatus BETWEEN 200 AND 299)
        ) WHERE rank = 1 ORDER BY lastAt ASC, id ASC
      `)
        .all()
        .map(readLog)
    )
  }

  list(filters: PegolottiLogFilters): PegolottiLogPage {
    const { id, supplierId, category, operation, periodDays, offset = 0 } = filters
    const since = periodDays ? new Date(Date.now() - periodDays * 86_400_000).toISOString() : null
    return this.withDatabase((db) => {
      const rows = db
        .prepare(`
        SELECT * FROM pegolottiLogs
        WHERE (? IS NULL OR id = ?) AND (? IS NULL OR supplierId = ?) AND (? IS NULL OR category = ?)
          AND (? IS NULL OR operation = ?) AND (? IS NULL OR lastAt >= ?)
        ORDER BY lastAt DESC, id DESC LIMIT ? OFFSET ?
      `)
        .all(
          id ?? null,
          id ?? null,
          supplierId ?? null,
          supplierId ?? null,
          category ?? null,
          category ?? null,
          operation ?? null,
          operation ?? null,
          since,
          since,
          PEGOLOTTI_LOG_PAGE_SIZE + 1,
          offset
        )
      return {
        items: rows.slice(0, PEGOLOTTI_LOG_PAGE_SIZE).map(readLog),
        hasMore: rows.length > PEGOLOTTI_LOG_PAGE_SIZE
      }
    })
  }

  private record(event: PegolottiLogEvent): PegolottiLog {
    const now = new Date().toISOString()
    const runId = event.runId && /^[a-z0-9_-]{1,80}$/i.test(event.runId) ? event.runId : null
    const retryAt =
      event.retryAt && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(event.retryAt) ? event.retryAt : null
    const lastInvoiceId =
      event.operation === 'invoice-analysis'
        ? (pegolottiInvoiceReviewTargetSchema.shape.invoiceId.safeParse(event.invoiceId).data ??
          null)
        : null
    const metroInvoiceShape =
      event.supplierId === 'metro' &&
      event.operation === 'invoice-list' &&
      event.code === 'incompatible-response'
        ? validateMetroInvoiceShape(event.metroInvoiceShape)
        : undefined
    const connectorReview = pegolottiConnectorReviewProvenanceSchema.safeParse(
      event.connectorReview
    ).data
    return this.withDatabase((db) =>
      readLog(
        db
          .prepare(`
      INSERT INTO pegolottiLogs
        (id, code, operation, supplierId, category, build, firstAt, lastAt, occurrences, runId, httpStatus, retryAt, metroInvoiceShape, lastInvoiceId, connectorReview)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(build, supplierId, operation, code, httpStatus) DO UPDATE SET
        lastAt = excluded.lastAt, occurrences = pegolottiLogs.occurrences + excluded.occurrences,
        runId = excluded.runId, retryAt = excluded.retryAt,
        metroInvoiceShape = excluded.metroInvoiceShape, lastInvoiceId = excluded.lastInvoiceId,
        connectorReview = excluded.connectorReview
      RETURNING *
    `)
          .get(
            randomUUID(),
            event.code,
            event.operation,
            event.supplierId ?? '',
            PEGOLOTTI_LOG_CATEGORIES[event.code],
            this.build,
            now,
            now,
            event.occurrences ?? 1,
            runId,
            event.httpStatus ?? 0,
            retryAt,
            metroInvoiceShape ? JSON.stringify(metroInvoiceShape) : null,
            lastInvoiceId,
            connectorReview ? JSON.stringify(connectorReview) : null
          )!
      )
    )
  }

  private withDatabase<T>(query: (database: Database) => T): T {
    if (!this.initialized) {
      mkdirSync(this.root, { recursive: true, mode: 0o700 })
    }
    const result = withPegolottiRequestDatabase(this.path, { timeout: 1000 }, (database) => {
      if (!this.initialized) {
        database.exec(`
          CREATE TABLE IF NOT EXISTS pegolottiLogs (
            id TEXT PRIMARY KEY, code TEXT NOT NULL, operation TEXT NOT NULL,
            supplierId TEXT NOT NULL, category TEXT NOT NULL, build TEXT NOT NULL,
            firstAt TEXT NOT NULL, lastAt TEXT NOT NULL, occurrences INTEGER NOT NULL,
            runId TEXT, httpStatus INTEGER NOT NULL, retryAt TEXT, metroInvoiceShape TEXT, lastInvoiceId TEXT, connectorReview TEXT,
            UNIQUE(build, supplierId, operation, code, httpStatus)
          );
          CREATE INDEX IF NOT EXISTS pegolottiLogsRecent ON pegolottiLogs(lastAt DESC, id DESC);
          CREATE TABLE IF NOT EXISTS pegolottiMaintenance (
            id INTEGER PRIMARY KEY CHECK(id = 1), sessionId TEXT NOT NULL,
            workspaceId TEXT NOT NULL, runId TEXT NOT NULL, automaticSince TEXT
          );
        `)
        const columns = database.prepare('PRAGMA table_info(pegolottiLogs)').all()
        if (!columns.some(({ name }) => name === 'metroInvoiceShape')) {
          database.exec('ALTER TABLE pegolottiLogs ADD COLUMN metroInvoiceShape TEXT')
        }
        if (!columns.some(({ name }) => name === 'lastInvoiceId')) {
          database.exec('ALTER TABLE pegolottiLogs ADD COLUMN lastInvoiceId TEXT')
        }
        if (!columns.some(({ name }) => name === 'connectorReview')) {
          database.exec('ALTER TABLE pegolottiLogs ADD COLUMN connectorReview TEXT')
        }
        database.exec(`
          UPDATE pegolottiLogs SET category = 'warning'
          WHERE code = 'pagination-inconsistent' AND category = 'incident'
        `)
        initializeMaintenanceDeliveryJournal(database)
      }
      return query(database)
    })
    this.initialized = true
    return result
  }
}
