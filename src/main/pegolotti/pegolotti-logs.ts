import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  PEGOLOTTI_LOG_CATEGORIES,
  PEGOLOTTI_LOG_OPERATIONS,
  PEGOLOTTI_LOG_PAGE_SIZE,
  isPegolottiLogSuccess,
  type PegolottiLogSuccess,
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
import { MaintenanceDeliveryJournal } from './maintenance-delivery-journal'
import { readMaintenanceMetrics, type FinishedMaintenanceAttempt } from './maintenance-metrics'
import { validateMetroInvoiceShape } from './metro-invoice-shape'
import { readPegolottiLog as readLog } from './pegolotti-log-row'
import { initializePegolottiLogSchema, OPEN_PEGOLOTTI_LOG_EPISODES } from './pegolotti-log-schema'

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

export type PegolottiLogReporter = (event: PegolottiLogEvent | PegolottiLogSuccess) => void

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

  report = (event: PegolottiLogEvent | PegolottiLogSuccess): void => {
    try {
      for (const log of isPegolottiLogSuccess(event) ? this.resolve(event) : [this.record(event)]) {
        this.onChange?.(log)
      }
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
        AND resolvedAt IS NULL AND code <> 'pagination-inconsistent'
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
            AND category = 'incident' AND code = 'incompatible-response' AND resolvedAt IS NULL
            AND (httpStatus = 0 OR httpStatus BETWEEN 200 AND 299)
        ) WHERE rank = 1 ORDER BY lastAt ASC, id ASC
      `)
        .all()
        .map(readLog)
    )
  }

  list(filters: PegolottiLogFilters): PegolottiLogPage {
    const { id, supplierId, category, operation, periodDays, resolution, offset = 0 } = filters
    const since = periodDays ? new Date(Date.now() - periodDays * 86_400_000).toISOString() : null
    const source =
      resolution === 'open'
        ? `(${OPEN_PEGOLOTTI_LOG_EPISODES})`
        : resolution === 'resolved'
          ? '(SELECT * FROM pegolottiLogs WHERE resolvedAt IS NOT NULL)'
          : 'pegolottiLogs'
    return this.withDatabase((db) => {
      const rows = db
        .prepare(`
        SELECT * FROM ${source}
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

  /** Closes the episodes a later success of the same operation proves over; owner requests stay. */
  private resolve({ succeeded, supplierId, startedAt }: PegolottiLogSuccess): PegolottiLog[] {
    const operations = succeeded.filter((operation) => PEGOLOTTI_LOG_OPERATIONS.includes(operation))
    if (!operations.length || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(startedAt)) {
      return []
    }
    return this.withDatabase((db) =>
      db
        .prepare(`
        UPDATE pegolottiLogs SET resolvedAt = ?
        WHERE resolvedAt IS NULL AND supplierId = ? AND lastAt < ?
          AND operation IN (${operations.map(() => '?').join(', ')})
          AND connectorReview IS NULL AND code <> 'product-unavailable'
        RETURNING *
      `)
        .all(new Date().toISOString(), supplierId, startedAt, ...operations)
        .map(readLog)
    )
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
        firstAt = CASE WHEN pegolottiLogs.resolvedAt IS NULL THEN pegolottiLogs.firstAt ELSE excluded.firstAt END,
        occurrences = excluded.occurrences +
          CASE WHEN pegolottiLogs.resolvedAt IS NULL THEN pegolottiLogs.occurrences ELSE 0 END,
        lastAt = excluded.lastAt, resolvedAt = NULL, runId = excluded.runId, retryAt = excluded.retryAt,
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
        initializePegolottiLogSchema(database)
      }
      return query(database)
    })
    this.initialized = true
    return result
  }
}
