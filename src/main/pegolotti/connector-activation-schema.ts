import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'
import { existsSync } from 'node:fs'
import type Database from '../sqlite/sync-database'
import { join } from 'node:path'
import { connectorDocumentRecoveriesSchema } from './connector-document-recoveries'
import { connectorRegistryTableExists } from './connector-registry-table'
import { connectorWorkflowSchema } from './connector-workflow-schema'

export const connectorDeliveriesTable = 'pegolottiConnectorDeliveries'
export const connectorSchedulePausesTable = 'pegolottiConnectorSchedulePauses'

export function withRegistryTable<T>(
  path: string,
  table: string,
  fallback: T,
  operation: (db: Database) => T,
  readonly = true
): T {
  if (!existsSync(path)) {
    return fallback
  }
  return withPegolottiRequestDatabase(path, { readonly, timeout: 1000 }, (db) =>
    connectorRegistryTableExists(db, table) ? operation(db) : fallback
  )
}

export function connectorRegistryPath(profileDirectory: string): string {
  return join(profileDirectory, 'connector-activation.sqlite3')
}

export const connectorActivationSchema = `
  ${connectorWorkflowSchema}
  CREATE TABLE IF NOT EXISTS ${connectorDeliveriesTable} (
    dispatchId TEXT PRIMARY KEY, taskId TEXT NOT NULL, commitHash TEXT NOT NULL,
    status TEXT NOT NULL, reason TEXT, origin TEXT, manifest TEXT, recipeProof TEXT, diagnostic TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS pegolottiConnectorOrigin
    ON ${connectorDeliveriesTable}(origin) WHERE status = 'activated';
  ${connectorDocumentRecoveriesSchema}
  CREATE TABLE IF NOT EXISTS ${connectorSchedulePausesTable} (
    origin TEXT PRIMARY KEY, dispatchId TEXT NOT NULL, enabledAutomationIds TEXT NOT NULL
  );
`

export function ensureConnectorReceiptColumns(db: Database): void {
  const columns = db.prepare(`PRAGMA table_info(${connectorDeliveriesTable})`).all()
  if (!columns.some(({ name }) => name === 'recipeProof')) {
    db.exec(`ALTER TABLE ${connectorDeliveriesTable} ADD COLUMN recipeProof TEXT`)
  }
  if (!columns.some(({ name }) => name === 'diagnostic')) {
    db.exec(`ALTER TABLE ${connectorDeliveriesTable} ADD COLUMN diagnostic TEXT`)
  }
  if (!columns.some(({ name }) => name === 'activatedAt')) {
    db.exec(`ALTER TABLE ${connectorDeliveriesTable} ADD COLUMN activatedAt TEXT`)
  }
  if (!columns.some(({ name }) => name === 'catalogueRevision')) {
    db.exec(`ALTER TABLE ${connectorDeliveriesTable} ADD COLUMN catalogueRevision INTEGER`)
  }
}
