import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreReplacementRules } from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { attestedSameStoreBrand } from './restaurant-product-match-identity'
import { readCataloguePack } from './supplier-catalogue-identity'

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

// A close size stays within a quarter of the reference's own weight or volume per item.
const CLOSE_SIZE_RATIO = 1.25

const strictIdentity =
  'Tant que vous n’avez pas indiqué quels remplacements vous acceptez, seul un remplacement strictement identique (même marque, même poids ou volume, même conditionnement) est appliqué.'

/**
 * Why a replacement breaks the owner's rules; such a suggestion is kept aside, never applied.
 * Before the owner answers, only a strictly identical replacement passes.
 */
export function replacementRuleObjection(
  answered: PegolottiStoreReplacementRules | null,
  reference: PegolottiCatalogueProduct | null,
  offer: PegolottiCatalogueProduct
): string | null {
  const rules = answered ?? { brand: 'same-brand', size: 'same-size' }
  const objection = (owner: string) => (answered ? owner : strictIdentity)
  if (!reference) {
    return objection(
      'Vos règles de remplacement se vérifient sur la référence de départ : indiquez-la.'
    )
  }
  if (rules.brand === 'same-brand' && !attestedSameStoreBrand(reference, offer)) {
    return objection('Vos règles de remplacement demandent la même marque.')
  }
  const first = readCataloguePack(reference)
  const second = readCataloguePack(offer)
  if (!answered && first.units !== second.units) {
    return strictIdentity
  }
  if (!first.measurement && !second.measurement) {
    // Strict identity needs the size attested, not merely absent on both sides.
    return answered ? null : strictIdentity
  }
  if (
    !first.measurement ||
    !second.measurement ||
    first.measurement.unit !== second.measurement.unit
  ) {
    return objection(
      'Le poids ou le volume unitaire n’est pas attesté des deux côtés pour appliquer vos règles.'
    )
  }
  const ratio =
    Math.max(first.measurement.amount, second.measurement.amount) /
    Math.min(first.measurement.amount, second.measurement.amount)
  if (rules.size === 'same-size' && ratio > 1.000001) {
    return objection('Vos règles de remplacement demandent le même poids ou volume unitaire.')
  }
  if (ratio > CLOSE_SIZE_RATIO) {
    return 'Vos règles de remplacement demandent un poids ou volume unitaire proche.'
  }
  return null
}
