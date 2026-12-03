import type Database from '../sqlite/sync-database'

export function connectorRegistryTableExists(db: Database, table: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table)
  )
}
