import type Database from '../sqlite/sync-database'
import { initializeMaintenanceDeliveryJournal } from './maintenance-delivery-journal'

export function initializePegolottiLogSchema(database: Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS pegolottiLogs (
      id TEXT PRIMARY KEY, code TEXT NOT NULL, operation TEXT NOT NULL,
      supplierId TEXT NOT NULL, category TEXT NOT NULL, build TEXT NOT NULL,
      firstAt TEXT NOT NULL, lastAt TEXT NOT NULL, occurrences INTEGER NOT NULL,
      runId TEXT, httpStatus INTEGER NOT NULL, retryAt TEXT, metroInvoiceShape TEXT, lastInvoiceId TEXT, connectorReview TEXT,
      resolvedAt TEXT,
      UNIQUE(build, supplierId, operation, code, httpStatus)
    );
    CREATE INDEX IF NOT EXISTS pegolottiLogsRecent ON pegolottiLogs(lastAt DESC, id DESC);
    CREATE TABLE IF NOT EXISTS pegolottiMaintenance (
      id INTEGER PRIMARY KEY CHECK(id = 1), sessionId TEXT NOT NULL,
      workspaceId TEXT NOT NULL, runId TEXT NOT NULL, automaticSince TEXT
    );
  `)
  const columns = database.prepare('PRAGMA table_info(pegolottiLogs)').all()
  for (const column of ['metroInvoiceShape', 'lastInvoiceId', 'connectorReview', 'resolvedAt']) {
    if (!columns.some(({ name }) => name === column)) {
      database.exec(`ALTER TABLE pegolottiLogs ADD COLUMN ${column} TEXT`)
      if (column === 'resolvedAt') {
        // Rows from before episodes were tracked are history unless they recur within the month.
        database
          .prepare('UPDATE pegolottiLogs SET resolvedAt = lastAt WHERE lastAt < ?')
          .run(new Date(Date.now() - 30 * 86_400_000).toISOString())
      }
    }
  }
  database.exec(`
    UPDATE pegolottiLogs SET category = 'warning'
    WHERE code = 'pagination-inconsistent' AND category = 'incident'
  `)
  initializeMaintenanceDeliveryJournal(database)
}

/** Builds repeat the same problem under a new row; an open episode shows once, with its whole count. */
export const OPEN_PEGOLOTTI_LOG_EPISODES = `
  SELECT id, code, operation, supplierId, category, build, episodeFirstAt AS firstAt, lastAt,
    episodeOccurrences AS occurrences, runId, httpStatus, retryAt, metroInvoiceShape,
    lastInvoiceId, connectorReview, resolvedAt
  FROM (
    SELECT *,
      ROW_NUMBER() OVER episode AS episodeRank,
      SUM(occurrences) OVER (PARTITION BY supplierId, operation, code, httpStatus) AS episodeOccurrences,
      MIN(firstAt) OVER (PARTITION BY supplierId, operation, code, httpStatus) AS episodeFirstAt
    FROM pegolottiLogs WHERE resolvedAt IS NULL
    WINDOW episode AS (PARTITION BY supplierId, operation, code, httpStatus ORDER BY lastAt DESC, id DESC)
  ) WHERE episodeRank = 1
`
