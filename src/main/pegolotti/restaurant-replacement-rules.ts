import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreReplacementRules } from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import {
  contradictoryStoreMatchIdentity,
  differentStoreUnitMeasure
} from './restaurant-product-match-identity'

export function initializeRestaurantReplacementRules(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS restaurantReplacementRules (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    brand TEXT NOT NULL CHECK (brand IN ('same-brand', 'any-brand')),
    size TEXT NOT NULL CHECK (size IN ('same-size', 'close-size')),
    updatedAt TEXT NOT NULL
  )`)
}

export function readRestaurantReplacementRules(
  db: Database
): PegolottiStoreReplacementRules | null {
  const row = db.prepare('SELECT brand, size, updatedAt FROM restaurantReplacementRules').get()
  return row
    ? {
        brand: row.brand === 'same-brand' ? 'same-brand' : 'any-brand',
        size: row.size === 'same-size' ? 'same-size' : 'close-size',
        updatedAt: String(row.updatedAt)
      }
    : null
}

export function writeRestaurantReplacementRules(
  db: Database,
  { brand, size }: Omit<PegolottiStoreReplacementRules, 'updatedAt'>
): PegolottiStoreReplacementRules {
  db.prepare(`INSERT INTO restaurantReplacementRules (id, brand, size, updatedAt) VALUES (1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET brand = excluded.brand, size = excluded.size,
      updatedAt = excluded.updatedAt`).run(brand, size, new Date().toISOString())
  return readRestaurantReplacementRules(db)!
}

/** Why a replacement breaks the owner's rules; such a suggestion is kept aside, never applied. */
export function replacementRuleObjection(
  db: Database,
  reference: PegolottiCatalogueProduct,
  offer: PegolottiCatalogueProduct
): string | null {
  const rules = readRestaurantReplacementRules(db)
  if (rules?.brand === 'same-brand') {
    const brand = contradictoryStoreMatchIdentity(reference, offer, 'alternative')
    if (brand && /marque/u.test(brand)) {
      return 'Vos règles de remplacement demandent la même marque.'
    }
  }
  if (rules?.size === 'same-size' && differentStoreUnitMeasure(reference, offer)) {
    return 'Vos règles de remplacement demandent le même poids ou volume unitaire.'
  }
  return null
}
