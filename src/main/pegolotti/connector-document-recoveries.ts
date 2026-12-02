import type { SqliteRow } from '../sqlite/sqlite-statement'
import type Database from '../sqlite/sync-database'
import { connectorRegistryTableExists } from './connector-activation-record'
import type { SupplierDocumentOperation } from './supplier-adapter'

const documentRecoveriesTable = 'pegolottiConnectorDocumentRecoveries'

export const connectorDocumentRecoveriesSchema = `
  CREATE TABLE IF NOT EXISTS ${documentRecoveriesTable} (
    dispatchId TEXT NOT NULL REFERENCES pegolottiConnectorDeliveries(dispatchId),
    operation TEXT NOT NULL CHECK(operation IN ('invoice-list', 'orders')),
    repairDispatchId TEXT NOT NULL REFERENCES pegolottiConnectorDeliveries(dispatchId),
    PRIMARY KEY (dispatchId, operation)
  );
`

export function readConnectorDocumentRecoveries(db: Database): (dispatchId: string) => SqliteRow[] {
  const recoveries = connectorRegistryTableExists(db, documentRecoveriesTable)
    ? db.prepare(`SELECT recovery.operation, recovery.repairDispatchId
      FROM ${documentRecoveriesTable} AS recovery
      JOIN pegolottiConnectorDeliveries AS repair ON repair.dispatchId = recovery.repairDispatchId
      WHERE recovery.dispatchId = ? ORDER BY repair.rowid`)
    : null
  return (dispatchId) => recoveries?.all(dispatchId) ?? []
}

export function recordConnectorDocumentRecoveries(
  db: Database,
  dispatchId: string,
  replacesDispatchId: string,
  operation: SupplierDocumentOperation | undefined
): void {
  if (operation) {
    db.prepare(`INSERT INTO ${documentRecoveriesTable}
      (dispatchId, operation, repairDispatchId) VALUES (?, ?, ?)`).run(
      dispatchId,
      operation,
      dispatchId
    )
  }
  db.prepare(`INSERT OR IGNORE INTO ${documentRecoveriesTable}
    (dispatchId, operation, repairDispatchId)
    SELECT ?, operation, repairDispatchId FROM ${documentRecoveriesTable}
    WHERE dispatchId = ?`).run(dispatchId, replacesDispatchId)
}
