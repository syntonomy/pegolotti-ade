import type Database from '../sqlite/sync-database'
import { initializeRestaurantOrderLineLinks } from './restaurant-order-line-links'
import { initializeRestaurantProductMerges } from './restaurant-product-merges'
import { initializeRestaurantReplacementRules } from './restaurant-replacement-rules'
import { initializeRestaurantStoreSearchSettings } from './restaurant-store-search-settings'
import { initializeRestaurantProductProposals } from './restaurant-product-proposals'
import { initializeRestaurantProductReview } from './restaurant-product-review'
import { initializeRestaurantRecipeNeedBindings } from './restaurant-recipe-need-bindings'
import { initializeRestaurantRecipeEdits } from './restaurant-recipe-edits'
import { initializeRestaurantInventory } from './restaurant-stock-register-schema'
import { initializeRestaurantPurchaseProducts } from './restaurant-store-purchases'
import { initializeRestaurantReferenceHistory } from './restaurant-store-reference-history'

export function initializeRestaurantStoreSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantProducts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, searchName TEXT NOT NULL,
      unit TEXT NOT NULL CHECK (unit IN ('piece', 'kg', 'l')), createdAt TEXT NOT NULL,
      nameOrigin TEXT NOT NULL DEFAULT 'manual' CHECK (nameOrigin IN ('purchase', 'manual')),
      mergedInto TEXT REFERENCES restaurantProducts(id),
      UNIQUE (searchName, unit)
    );
    CREATE TABLE IF NOT EXISTS restaurantProductOffers (
      id TEXT PRIMARY KEY, productId TEXT NOT NULL REFERENCES restaurantProducts(id),
      supplierId TEXT NOT NULL REFERENCES suppliers(id), supplierProductId TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('exact', 'alternative')),
      relationship TEXT CHECK (
        (kind = 'exact' AND relationship IN ('identique', 'autre_conditionnement'))
        OR (kind = 'alternative' AND relationship = 'alternative')
      ),
      quantityPerPack REAL CHECK (quantityPerPack > 0 AND quantityPerPack <= 1000000),
      linkedAt TEXT NOT NULL, endedAt TEXT, offerWhenLinked TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS restaurantProductActiveOffer
      ON restaurantProductOffers(productId, supplierId, supplierProductId) WHERE endedAt IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS restaurantProductExactOffer
      ON restaurantProductOffers(supplierId, supplierProductId) WHERE endedAt IS NULL AND kind = 'exact';
    CREATE INDEX IF NOT EXISTS restaurantProductOfferHistory
      ON restaurantProductOffers(productId, linkedAt DESC, id);
    CREATE INDEX IF NOT EXISTS restaurantProductExactOfferHistory
      ON restaurantProductOffers(supplierId, supplierProductId, linkedAt DESC) WHERE kind = 'exact';
  `)
  initializeRestaurantPurchaseProducts(db)
  initializeRestaurantOrderLineLinks(db)
  initializeRestaurantInventory(db)
  initializeRestaurantProductReview(db)
  initializeRestaurantProductProposals(db)
  initializeRestaurantProductMerges(db)
  initializeRestaurantReplacementRules(db)
  initializeRestaurantStoreSearchSettings(db)
  const offerColumns = db.prepare('PRAGMA table_info(restaurantProductOffers)').all()
  if (!offerColumns.some(({ name }) => name === 'relationship')) {
    db.exec(`
      ALTER TABLE restaurantProductOffers ADD COLUMN relationship TEXT CHECK (
        (kind = 'exact' AND relationship IN ('identique', 'autre_conditionnement'))
        OR (kind = 'alternative' AND relationship = 'alternative')
      );
      UPDATE restaurantProductOffers AS link SET relationship = 'autre_conditionnement'
      WHERE link.kind = 'exact' AND EXISTS (
        SELECT 1 FROM restaurantProductProposalCandidates WHERE acceptedLinkId = link.id
          AND kind = 'autre_conditionnement'
      ) AND NOT EXISTS (
        SELECT 1 FROM restaurantProductProposalCandidates WHERE acceptedLinkId = link.id
          AND kind <> 'autre_conditionnement'
      );
    `)
  }
  if (!offerColumns.some(({ name }) => name === 'usageComment')) {
    db.exec(`
      ALTER TABLE restaurantProductOffers ADD COLUMN usageComment TEXT
        CHECK (usageComment IS NULL OR (kind = 'alternative' AND length(usageComment) <= 500))
    `)
  }
  if (!offerColumns.some(({ name }) => name === 'referenceLinkId')) {
    db.exec(
      'ALTER TABLE restaurantProductOffers ADD COLUMN referenceLinkId TEXT REFERENCES restaurantProductOffers(id)'
    )
  }
  initializeRestaurantReferenceHistory(db)
  initializeRestaurantRecipeNeedBindings(db)
  initializeRestaurantRecipeEdits(db)
  const productColumns = db.prepare('PRAGMA table_info(restaurantProducts)').all()
  if (!productColumns.some(({ name }) => name === 'mergedInto')) {
    db.exec(
      'ALTER TABLE restaurantProducts ADD COLUMN mergedInto TEXT REFERENCES restaurantProducts(id)'
    )
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS restaurantProductsByMerge ON restaurantProducts(mergedInto) WHERE mergedInto IS NOT NULL'
  )
  if (!productColumns.some(({ name }) => name === 'nameOrigin')) {
    db.exec('SAVEPOINT restaurantProductNameOrigin')
    try {
      db.exec(`
        ALTER TABLE restaurantProducts ADD COLUMN nameOrigin TEXT NOT NULL DEFAULT 'manual'
          CHECK (nameOrigin IN ('purchase', 'manual'));
        UPDATE restaurantProducts SET nameOrigin = 'purchase'
        WHERE substr(searchName, -(length(id) + 1)) = char(31) || id;
      `)
      db.exec('RELEASE restaurantProductNameOrigin')
    } catch (error) {
      db.exec('ROLLBACK TO restaurantProductNameOrigin; RELEASE restaurantProductNameOrigin')
      throw error
    }
  }
}
