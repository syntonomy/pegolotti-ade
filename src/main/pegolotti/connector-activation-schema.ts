import { existsSync } from 'node:fs'
import Database from '../sqlite/sync-database'
import { join } from 'node:path'
import { connectorDocumentRecoveriesSchema } from './connector-document-recoveries'
import { connectorRegistryTableExists } from './connector-activation-record'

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
  const db = new Database(path, { readonly, timeout: 1000 })
  try {
    return connectorRegistryTableExists(db, table) ? operation(db) : fallback
  } finally {
    db.close()
  }
}

export function connectorRegistryPath(profileDirectory: string): string {
  return join(profileDirectory, 'connector-activation.sqlite3')
}

export const connectorActivationSchema = `
  CREATE TABLE IF NOT EXISTS ${connectorDeliveriesTable} (
    dispatchId TEXT PRIMARY KEY, taskId TEXT NOT NULL, commitHash TEXT NOT NULL,
    status TEXT NOT NULL, reason TEXT, origin TEXT, manifest TEXT, recipeProof TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS pegolottiConnectorOrigin
    ON ${connectorDeliveriesTable}(origin) WHERE status = 'activated';
  ${connectorDocumentRecoveriesSchema}
  CREATE TABLE IF NOT EXISTS ${connectorSchedulePausesTable} (
    origin TEXT PRIMARY KEY, dispatchId TEXT NOT NULL, enabledAutomationIds TEXT NOT NULL
  );
`

export function ensureConnectorRecipeProofColumn(db: Database): void {
  const columns = db.prepare(`PRAGMA table_info(${connectorDeliveriesTable})`).all()
  if (!columns.some(({ name }) => name === 'recipeProof')) {
    db.exec(`ALTER TABLE ${connectorDeliveriesTable} ADD COLUMN recipeProof TEXT`)
  }
}
