import type {
  PegolottiDiscoveryDecision,
  PegolottiDiscoveryEvidence,
  PegolottiDiscoveryInbox,
  PegolottiDiscoveryOffer,
  PegolottiDiscoveryProduct
} from '../../shared/pegolotti-supplier-discovery'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { isVisibleStoreProduct, readProductRow } from './restaurant-store-records'
import type { RestaurantStore } from './restaurant-store'
import { offerFromRow, recordDiscoveryOffer } from './supplier-discovery-offers'

export function initializeSupplierDiscovery(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierDiscoveryPreferences (
      productId TEXT PRIMARY KEY REFERENCES restaurantProducts(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      notes TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS supplierDiscoveryOffers (
      id TEXT PRIMARY KEY,
      productId TEXT NOT NULL REFERENCES restaurantProducts(id) ON DELETE CASCADE,
      sourceUrl TEXT NOT NULL,
      sourceKey TEXT NOT NULL,
      details TEXT NOT NULL,
      foundAt TEXT NOT NULL,
      observedAt TEXT NOT NULL,
      readAt TEXT,
      decision TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'accepted', 'rejected')),
      UNIQUE (productId, sourceUrl, sourceKey)
    );
    CREATE INDEX IF NOT EXISTS supplierDiscoveryOffersByProduct
      ON supplierDiscoveryOffers (productId, observedAt DESC, id);
    CREATE TABLE IF NOT EXISTS supplierDiscoveryOfferTerms (
      offerId TEXT NOT NULL REFERENCES supplierDiscoveryOffers(id) ON DELETE CASCADE,
      termsKey TEXT NOT NULL,
      PRIMARY KEY (offerId, termsKey)
    );
  `)
}

function discoveryProductFromRow(row: SqliteRow): PegolottiDiscoveryProduct {
  const { id: productId, name, unit } = readProductRow(row)
  return {
    productId,
    name,
    unit,
    offerCount: Number(row.offerCount ?? 0),
    unreadCount: Number(row.unreadCount ?? 0),
    enabled: row.enabled === 1,
    notes: String(row.notes ?? '')
  }
}

const discoveryProductsQuery = (singleProduct: boolean): string => `
  SELECT product.id, product.name, product.unit, product.searchName, product.mergedInto,
    preference.enabled, preference.notes, offers.offerCount, offers.unreadCount
  FROM restaurantProducts AS product
  LEFT JOIN supplierDiscoveryPreferences AS preference ON preference.productId = product.id
  LEFT JOIN (
    SELECT productId, COUNT(*) AS offerCount, SUM(readAt IS NULL) AS unreadCount
    FROM supplierDiscoveryOffers ${singleProduct ? 'WHERE productId = ?' : ''} GROUP BY productId
  ) AS offers ON offers.productId = product.id
`

export class SupplierDiscovery {
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly withDatabase: <T>(work: (db: Database) => T) => T,
    private readonly restaurantStore: RestaurantStore
  ) {}

  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }

  inbox(): PegolottiDiscoveryInbox {
    const products = this.withDatabase((db) =>
      db
        .prepare(`${discoveryProductsQuery(false)}
          WHERE product.mergedInto IS NULL AND (preference.enabled = 1 OR offers.offerCount > 0)
          ORDER BY product.searchName, product.unit
        `)
        .all()
        .filter(isVisibleStoreProduct)
        .map(discoveryProductFromRow)
    )
    return {
      products,
      unreadCount: products.reduce((sum, { unreadCount }) => sum + unreadCount, 0)
    }
  }

  product(productId: string): PegolottiDiscoveryProduct {
    return this.withDatabase((db) => {
      const row = db
        .prepare(`${discoveryProductsQuery(true)} WHERE product.id = ?`)
        .get(productId, productId)
      if (!row || !isVisibleStoreProduct(row)) {
        throw new Error('Cet article n’existe plus dans Mon magasin.')
      }
      return discoveryProductFromRow(row)
    })
  }

  watchedProducts(): PegolottiDiscoveryProduct[] {
    return this.inbox().products.filter((product) => product.enabled)
  }

  hasWatch(): boolean {
    return this.withDatabase((db) =>
      db
        .prepare(`
          SELECT product.id, product.name, product.searchName
          FROM supplierDiscoveryPreferences AS preference
          JOIN restaurantProducts AS product ON product.id = preference.productId
          WHERE preference.enabled = 1 AND product.mergedInto IS NULL
        `)
        .all()
        .some(isVisibleStoreProduct)
    )
  }

  listSearchProducts(
    query: string
  ): Pick<PegolottiDiscoveryProduct, 'productId' | 'name' | 'unit'>[] {
    return this.restaurantStore.listProducts(query).map(({ id: productId, name, unit }) => ({
      productId,
      name,
      unit
    }))
  }

  offers(productId: string): PegolottiDiscoveryOffer[] {
    this.product(productId)
    return this.withDatabase((db) =>
      db
        .prepare(`
        SELECT * FROM supplierDiscoveryOffers WHERE productId = ? ORDER BY observedAt DESC, id
      `)
        .all(productId)
        .map(offerFromRow)
    )
  }

  savePreference(productId: string, enabled: boolean, notes?: string): void {
    const current = this.product(productId)
    const nextNotes = notes ?? current.notes
    if (enabled === current.enabled && nextNotes === current.notes) {
      return
    }
    this.withDatabase((db) =>
      enabled || nextNotes
        ? db
            .prepare(`
          INSERT INTO supplierDiscoveryPreferences (productId, enabled, notes) VALUES (?, ?, ?)
          ON CONFLICT (productId) DO UPDATE SET enabled = excluded.enabled, notes = excluded.notes
        `)
            .run(productId, Number(enabled), nextNotes)
        : db.prepare('DELETE FROM supplierDiscoveryPreferences WHERE productId = ?').run(productId)
    )
    this.changed()
  }

  record(
    productId: string,
    input: PegolottiDiscoveryEvidence,
    watchOnly = false
  ): { offer: PegolottiDiscoveryOffer; newOffer: boolean; newTerms: boolean } {
    if (!this.product(productId).enabled && watchOnly) {
      throw new Error('La veille de cet article est désactivée.')
    }
    const result = this.withDatabase((db) => recordDiscoveryOffer(db, productId, input))
    if (result.newOffer || result.newTerms) {
      this.changed()
    }
    return result
  }

  markRead(productId: string, offerId: string): boolean {
    const updated = this.withDatabase(
      (db) =>
        db
          .prepare(`
        UPDATE supplierDiscoveryOffers SET readAt = ? WHERE productId = ? AND id = ? AND readAt IS NULL
      `)
          .run(new Date().toISOString(), productId, offerId).changes > 0
    )
    if (updated) {
      this.changed()
    }
    return updated
  }

  decide(
    productId: string,
    offerId: string,
    decision: PegolottiDiscoveryDecision['decision']
  ): boolean {
    const updated = this.withDatabase(
      (db) =>
        db
          .prepare(`
        UPDATE supplierDiscoveryOffers SET decision = ?, readAt = COALESCE(readAt, ?)
        WHERE productId = ? AND id = ?
      `)
          .run(decision, new Date().toISOString(), productId, offerId).changes > 0
    )
    if (updated) {
      this.changed()
    }
    return updated
  }
}
