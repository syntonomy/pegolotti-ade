import type { PegolottiBasketInput } from '../../shared/pegolotti-basket'
import {
  defaultPegolottiBasketPreferences,
  pegolottiBasketPreferencesSchema,
  type PegolottiBasketPreferenceChange,
  type PegolottiBasketPreferences
} from '../../shared/pegolotti-basket-preferences'
import type Database from '../sqlite/sync-database'
import {
  BasketCartApplicationStore,
  clearPegolottiBasketCartPlan,
  initializePegolottiBasketCartApplication
} from './basket-cart-application-store'
import {
  initializePegolottiBasketReceipts,
  PegolottiBasketReceiptStore
} from './basket-receipt-store'
import { RestaurantRecipeNeedBindings } from './restaurant-recipe-need-bindings'
import { RestaurantRecipeEdits } from './restaurant-recipe-edits'

export function initializePegolottiBasketDraft(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantBasketDraft (
      id INTEGER PRIMARY KEY CHECK (id = 1), document TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS restaurantBasketPreferences (
      id INTEGER PRIMARY KEY CHECK (id = 1), document TEXT NOT NULL
    );
  `)
  initializePegolottiBasketCartApplication(db)
  initializePegolottiBasketReceipts(db)
}

function writePreferences(db: Database, preferences: PegolottiBasketPreferences): void {
  db.prepare(`
    INSERT INTO restaurantBasketPreferences(id, document) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET document = excluded.document
  `).run(JSON.stringify(preferences))
}

export class PegolottiBasketDraft {
  private readonly listeners = new Set<() => void>()

  constructor(private readonly withDatabase: <T>(work: (db: Database) => T) => T) {}

  readonly carts = new BasketCartApplicationStore((work) => this.withDatabase(work))
  readonly receipts = new PegolottiBasketReceiptStore((work) => this.withDatabase(work))
  readonly recipeNeedBindings = new RestaurantRecipeNeedBindings((work) => this.withDatabase(work))
  readonly recipeEdits = new RestaurantRecipeEdits((work) => this.withDatabase(work))

  private invalidatePlanWith(work: (db: Database) => void): void {
    this.withDatabase((db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        work(db)
        clearPegolottiBasketCartPlan(db)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
  }

  read(): PegolottiBasketInput {
    return this.withDatabase((db) => {
      const row = db.prepare('SELECT document FROM restaurantBasketDraft WHERE id = 1').get()
      return row
        ? (JSON.parse(String(row.document)) as PegolottiBasketInput)
        : { needs: [], terms: [] }
    })
  }

  readPreferences(): PegolottiBasketPreferences {
    return this.withDatabase((db) => {
      const row = db.prepare('SELECT document FROM restaurantBasketPreferences WHERE id = 1').get()
      if (!row) {
        return defaultPegolottiBasketPreferences
      }
      try {
        return pegolottiBasketPreferencesSchema.parse(JSON.parse(String(row.document)))
      } catch {
        return defaultPegolottiBasketPreferences
      }
    })
  }

  // A price source, price basis or minimum scope change makes the saved cart plan obsolete.
  savePreferences(update: PegolottiBasketPreferenceChange): PegolottiBasketPreferences {
    const current = this.readPreferences()
    if ('habitualNeeds' in update) {
      const next = { ...current, habitualNeeds: update.habitualNeeds }
      this.withDatabase((db) => writePreferences(db, next))
      return next
    }
    const next: PegolottiBasketPreferences =
      'offerPrices' in update
        ? { ...current, offerPrices: update.offerPrices }
        : 'fulfillment' in update
          ? {
              ...current,
              fulfillments: { ...current.fulfillments, [update.supplierId]: update.fulfillment }
            }
          : {
              ...current,
              minimumScopes: { ...current.minimumScopes, [update.supplierId]: update.minimumScope }
            }
    this.invalidatePlanWith((db) => writePreferences(db, next))
    for (const listener of this.listeners) {
      listener()
    }
    return next
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  save(input: PegolottiBasketInput): void {
    this.invalidatePlanWith((db) =>
      db
        .prepare(`
        INSERT INTO restaurantBasketDraft(id, document) VALUES (1, ?)
        ON CONFLICT(id) DO UPDATE SET document = excluded.document
      `)
        .run(JSON.stringify(input))
    )
    for (const listener of this.listeners) {
      listener()
    }
  }
}
