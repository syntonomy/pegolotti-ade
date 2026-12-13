import type { PegolottiStoreSearchSettings } from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'

export function initializeRestaurantStoreSearchSettings(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS restaurantStoreSearchSettings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    archivedCatalogues INTEGER NOT NULL CHECK (archivedCatalogues IN (0, 1)),
    updatedAt TEXT NOT NULL
  )`)
}

/** Until the owner changes it, the review also searches the last catalogue of archived suppliers. */
export function readRestaurantStoreSearchSettings(db: Database): PegolottiStoreSearchSettings {
  const row = db.prepare('SELECT archivedCatalogues FROM restaurantStoreSearchSettings').get()
  return { archivedCatalogues: row ? row.archivedCatalogues === 1 : true }
}

export function writeRestaurantStoreSearchSettings(
  db: Database,
  { archivedCatalogues }: PegolottiStoreSearchSettings
): PegolottiStoreSearchSettings {
  db.prepare(`INSERT INTO restaurantStoreSearchSettings (id, archivedCatalogues, updatedAt)
    VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET archivedCatalogues = excluded.archivedCatalogues,
      updatedAt = excluded.updatedAt`).run(archivedCatalogues ? 1 : 0, new Date().toISOString())
  return readRestaurantStoreSearchSettings(db)
}
