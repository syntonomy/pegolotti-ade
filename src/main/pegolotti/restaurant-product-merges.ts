import { randomUUID } from 'node:crypto'
import {
  storeProductMergeOrigin,
  type PegolottiStoreLegacyMerge,
  type PegolottiStoreProductMerge,
  type PegolottiStoreProductMergeOrigin
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'

export type RestaurantProductMergeCause = {
  origin: PegolottiStoreProductMergeOrigin
  reason?: string
}

export function initializeRestaurantProductMerges(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS restaurantProductMerges (
    id TEXT PRIMARY KEY, keeperId TEXT NOT NULL, sourceId TEXT NOT NULL, mergedAt TEXT NOT NULL,
    origin TEXT NOT NULL, reason TEXT, offerIds TEXT NOT NULL, closedOfferIds TEXT NOT NULL,
    purchaseKeys TEXT NOT NULL, defaultReferenceIds TEXT NOT NULL, mergedChildren TEXT NOT NULL,
    separatedAt TEXT, recipeNeedBindings TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX IF NOT EXISTS restaurantProductMergesByKeeper ON restaurantProductMerges(keeperId);
  CREATE TABLE IF NOT EXISTS restaurantLegacyMergeChecks (
    sourceId TEXT PRIMARY KEY, keeperId TEXT NOT NULL, checkedAt TEXT NOT NULL
  );`)
  const columns = db.prepare('PRAGMA table_info(restaurantProductMerges)').all()
  if (!columns.some(({ name }) => name === 'recipeNeedBindings')) {
    db.exec(
      "ALTER TABLE restaurantProductMerges ADD COLUMN recipeNeedBindings TEXT NOT NULL DEFAULT '[]'"
    )
  }
}

function recipeNeedBindingKeys(db: Database, productId: string): string {
  const exists = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'restaurantRecipeNeedBindings'"
    )
    .get()
  if (!exists) {
    return '[]'
  }
  return JSON.stringify(
    db
      .prepare(
        'SELECT archiveBinding, needId FROM restaurantRecipeNeedBindings WHERE productId = ?'
      )
      .all(productId)
      .map(({ archiveBinding, needId }) => [String(archiveBinding), String(needId)])
  )
}

/** Owner separations stay final: automatic consolidation never joins these articles again. */
export function withoutSeparatedSources(
  db: Database,
  keeperId: string,
  sources: readonly string[]
): string[] {
  const separated = db.prepare(`SELECT 1 FROM restaurantProductMerges
    WHERE separatedAt IS NOT NULL AND ((keeperId = ? AND sourceId = ?) OR (keeperId = ? AND sourceId = ?))
    LIMIT 1`)
  const group = [keeperId, ...sources]
  return sources.filter((source) =>
    group.every((member) => member === source || !separated.get(member, source, source, member))
  )
}

export function areSeparatedRestaurantProducts(db: Database, first: string, second: string) {
  return withoutSeparatedSources(db, first, [second]).length === 0
}

/** Captures what a merge moves, before it moves it, so the owner can separate the articles later. */
export function journalRestaurantProductMerge(
  db: Database,
  keeperId: string,
  sources: readonly string[],
  closedOfferIds: readonly string[],
  mergedAt: string,
  cause: RestaurantProductMergeCause
): void {
  const ids = (sql: string, ...args: string[]) =>
    db
      .prepare(sql)
      .all(...args)
      .map(({ id }) => String(id))
  const closed = JSON.stringify(closedOfferIds)
  const insert = db.prepare(`INSERT INTO restaurantProductMerges
    (id, keeperId, sourceId, mergedAt, origin, reason, offerIds, closedOfferIds, purchaseKeys,
      defaultReferenceIds, mergedChildren, recipeNeedBindings)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const sourceId of sources) {
    const offerIds = ids('SELECT id FROM restaurantProductOffers WHERE productId = ?', sourceId)
    // A keeper duplicate closed in favour of this source's link comes back when the source leaves.
    const keeperClosed = ids(
      `SELECT closedLink.id FROM restaurantProductOffers AS closedLink
      JOIN restaurantProductOffers AS kept ON kept.supplierId = closedLink.supplierId
        AND kept.supplierProductId = closedLink.supplierProductId AND kept.productId = ?
        AND kept.endedAt IS NULL AND kept.id NOT IN (SELECT value FROM json_each(?))
      WHERE closedLink.productId = ? AND closedLink.id IN (SELECT value FROM json_each(?))`,
      sourceId,
      closed,
      keeperId,
      closed
    )
    insert.run(
      randomUUID(),
      keeperId,
      sourceId,
      mergedAt,
      cause.origin,
      cause.reason?.slice(0, 1000) ?? null,
      JSON.stringify(offerIds),
      JSON.stringify([...closedOfferIds.filter((id) => offerIds.includes(id)), ...keeperClosed]),
      JSON.stringify(
        ids(
          'SELECT identity AS id FROM restaurantPurchaseProductKeys WHERE productId = ?',
          sourceId
        )
      ),
      JSON.stringify(
        ids('SELECT id FROM restaurantProductDefaultReferences WHERE productId = ?', sourceId).map(
          Number
        )
      ),
      JSON.stringify(ids('SELECT id FROM restaurantProducts WHERE mergedInto = ?', sourceId)),
      recipeNeedBindingKeys(db, sourceId)
    )
  }
}

export function readRestaurantProductMerges(
  db: Database,
  keeperId: string
): PegolottiStoreProductMerge[] {
  return db
    .prepare(`SELECT merge.id, merge.sourceId, merge.mergedAt, merge.origin, merge.reason,
      source.name AS sourceName
    FROM restaurantProductMerges AS merge
    JOIN restaurantProducts AS source ON source.id = merge.sourceId
    WHERE merge.keeperId = ? AND merge.separatedAt IS NULL AND source.mergedInto = merge.keeperId
    ORDER BY merge.mergedAt DESC, merge.id`)
    .all(keeperId)
    .map((row) => ({
      id: String(row.id),
      sourceId: String(row.sourceId),
      sourceName: String(row.sourceName),
      mergedAt: String(row.mergedAt),
      origin: storeProductMergeOrigin(row.origin),
      reason: typeof row.reason === 'string' ? row.reason : null
    }))
}

/** Merges made before the journal: nothing records what they moved, so they cannot be separated. */
export function readRestaurantLegacyMerges(db: Database): PegolottiStoreLegacyMerge[] {
  return db
    .prepare(`SELECT source.id AS sourceId, source.name AS sourceName, keeper.id AS keeperId,
      keeper.name AS keeperName
    FROM restaurantProducts AS source
    JOIN restaurantProducts AS keeper ON keeper.id = source.mergedInto
    WHERE NOT EXISTS (SELECT 1 FROM restaurantProductMerges
        WHERE sourceId = source.id AND separatedAt IS NULL)
      AND NOT EXISTS (SELECT 1 FROM restaurantLegacyMergeChecks
        WHERE sourceId = source.id AND keeperId = source.mergedInto)
    ORDER BY keeper.searchName, source.searchName, source.id`)
    .all()
    .map((row) => ({
      sourceId: String(row.sourceId),
      sourceName: String(row.sourceName),
      keeperId: String(row.keeperId),
      keeperName: String(row.keeperName)
    }))
}

export function keepRestaurantLegacyMerge(db: Database, sourceId: string): void {
  const merge = readRestaurantLegacyMerges(db).find((entry) => entry.sourceId === sourceId)
  if (!merge) {
    throw new Error('Cette fusion ancienne a déjà été vérifiée ou a changé depuis son affichage.')
  }
  db.prepare(`INSERT INTO restaurantLegacyMergeChecks (sourceId, keeperId, checkedAt)
    VALUES (?, ?, ?) ON CONFLICT(sourceId) DO UPDATE SET keeperId = excluded.keeperId,
      checkedAt = excluded.checkedAt`).run(sourceId, merge.keeperId, new Date().toISOString())
}

const jsonIds = (value: unknown): unknown[] => {
  const parsed: unknown = JSON.parse(String(value ?? '[]'))
  return Array.isArray(parsed) ? parsed : []
}

/** Gives the absorbed article back what the merge moved, as long as it still sits on the keeper. */
export function separateRestaurantProductMerge(
  db: Database,
  keeperId: string,
  mergeId: string
): void {
  const merge = db
    .prepare(`SELECT merge.* FROM restaurantProductMerges AS merge
    JOIN restaurantProducts AS source ON source.id = merge.sourceId AND source.mergedInto = merge.keeperId
    JOIN restaurantProducts AS keeper ON keeper.id = merge.keeperId AND keeper.mergedInto IS NULL
    WHERE merge.id = ? AND merge.keeperId = ? AND merge.separatedAt IS NULL`)
    .get(mergeId, keeperId)
  if (!merge) {
    throw new Error('Cette fusion a déjà été séparée ou a changé depuis son affichage.')
  }
  const sourceId = String(merge.sourceId)
  const mergedAt = String(merge.mergedAt)
  const restore = (sql: string, ids: unknown[], ...args: (string | null)[]) =>
    db.prepare(sql).run(...args, JSON.stringify(ids))
  restore(
    `UPDATE restaurantProductOffers SET productId = ?
    WHERE productId = ? AND id IN (SELECT value FROM json_each(?))`,
    jsonIds(merge.offerIds),
    sourceId,
    keeperId
  )
  restore(
    `UPDATE restaurantProductOffers SET endedAt = NULL
    WHERE endedAt = ? AND id IN (SELECT value FROM json_each(?))`,
    jsonIds(merge.closedOfferIds),
    mergedAt
  )
  restore(
    `UPDATE restaurantPurchaseProductKeys SET productId = ?
    WHERE productId = ? AND identity IN (SELECT value FROM json_each(?))`,
    jsonIds(merge.purchaseKeys),
    sourceId,
    keeperId
  )
  restore(
    `UPDATE restaurantProductDefaultReferences
    SET productId = ?, endedAt = CASE WHEN endedAt = ? THEN NULL ELSE endedAt END
    WHERE productId = ? AND id IN (SELECT value FROM json_each(?))`,
    jsonIds(merge.defaultReferenceIds),
    sourceId,
    mergedAt,
    keeperId
  )
  if (jsonIds(merge.recipeNeedBindings).length) {
    restore(
      `UPDATE restaurantRecipeNeedBindings SET productId = ?
      WHERE productId = ? AND (archiveBinding, needId) IN
        (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))`,
      jsonIds(merge.recipeNeedBindings),
      sourceId,
      keeperId
    )
  }
  restore(
    `UPDATE restaurantProducts SET mergedInto = ?
    WHERE mergedInto = ? AND id IN (SELECT value FROM json_each(?))`,
    jsonIds(merge.mergedChildren),
    sourceId,
    keeperId
  )
  db.prepare('UPDATE restaurantProducts SET mergedInto = NULL WHERE id = ?').run(sourceId)
  db.prepare('UPDATE restaurantProductMerges SET separatedAt = ? WHERE id = ?').run(
    new Date().toISOString(),
    mergeId
  )
}
