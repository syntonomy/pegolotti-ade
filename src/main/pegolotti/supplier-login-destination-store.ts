import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'
import { connectorRegistryTableExists } from './connector-registry-table'
import { supplierLoginDestinationPath } from './supplier-login-destination-address'

const table = 'supplierLoginDestinations'
const file = (root: string) => join(root, 'supplier-login-destinations.sqlite3')
export type SupplierLoginDestination = { origin: string; path: string }

export class SupplierLoginDestinationStore {
  constructor(private readonly root: string) {}

  readLoginDestination(origin: string): SupplierLoginDestination | null {
    const path = file(this.root)
    if (!existsSync(path)) {
      return null
    }
    return withPegolottiRequestDatabase(path, { readonly: true, timeout: 1000 }, (db) => {
      if (!connectorRegistryTableExists(db, table)) {
        return null
      }
      const row = db.prepare(`SELECT path FROM ${table} WHERE origin = ?`).get(origin)
      return typeof row?.path === 'string' &&
        supplierLoginDestinationPath(row.path, origin) === row.path
        ? { origin, path: row.path }
        : null
    })
  }

  rememberLoginDestination(input: SupplierLoginDestination): void {
    if (supplierLoginDestinationPath(input.path, input.origin) !== input.path) {
      throw new Error('La destination de connexion fournisseur ne peut pas être mémorisée.')
    }
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
    withPegolottiRequestDatabase(file(this.root), { timeout: 1000 }, (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS ${table} (origin TEXT PRIMARY KEY, path TEXT NOT NULL)`)
      db.prepare(`INSERT INTO ${table} (origin, path) VALUES (?, ?)
        ON CONFLICT(origin) DO UPDATE SET path = excluded.path`).run(input.origin, input.path)
    })
  }
}
