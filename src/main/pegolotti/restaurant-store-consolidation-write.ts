import { isSameStoreOfferPackaging } from '../../shared/pegolotti-store-offer-packaging'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { readPegolottiCatalogueProduct } from './product-measurements'
import {
  journalRestaurantProductMerge,
  withoutSeparatedSources,
  type RestaurantProductMergeCause
} from './restaurant-product-merges'

const productReferenceTables = [
  'restaurantProductDefaultReferences',
  'restaurantInventoryObservations',
  'restaurantStockEvents',
  'restaurantRecipeNeedBindings',
  'restaurantProductProposalSets',
  'supplierDiscoveryPreferences',
  'supplierDiscoveryOffers'
]

function tableNames(db: Database): Set<string> {
  return new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(({ name }) => String(name))
  )
}

function draftNeeds(db: Database) {
  return db
    .prepare(`
    SELECT json_extract(need.value, '$.productId') AS productId,
           json_extract(need.value, '$.requiredReference.linkId') AS linkId
    FROM restaurantBasketDraft AS draft,
      json_each(CASE WHEN json_valid(draft.document) THEN draft.document ELSE '{}' END, '$.needs') AS need
    WHERE need.type = 'object'
  `)
    .all()
}

function activeCartProductIds(db: Database): Set<string> {
  const rows = db
    .prepare(`
    SELECT json_extract(line.value, '$.productId') AS productId
    FROM restaurantBasketCartPlan AS plan, json_each(plan.document, '$.result.lines') AS line
    WHERE json_extract(plan.document, '$.expiresAt') > ? AND line.type = 'object'
  `)
    .all(Date.now())
  return new Set(
    rows.flatMap(({ productId }) => (typeof productId === 'string' ? [productId] : []))
  )
}

export function restaurantStoreProtectedProductIds(db: Database): Set<string> {
  const tables = tableNames(db)
  const ids = protectedProductIds(
    db,
    tables,
    tables.has('restaurantBasketDraft') ? draftNeeds(db) : []
  )
  if (tables.has('restaurantBasketCartPlan')) {
    for (const id of activeCartProductIds(db)) {
      ids.add(id)
    }
  }
  return ids
}

function protectedProductIds(
  db: Database,
  tables: Set<string>,
  draft: readonly SqliteRow[],
  reviewed = false
): Set<string> {
  const rows = productReferenceTables
    .filter(
      (table) =>
        tables.has(table) &&
        (!reviewed ||
          ![
            'restaurantProductDefaultReferences',
            'restaurantProductProposalSets',
            'restaurantRecipeNeedBindings'
          ].includes(table))
    )
    .flatMap((table) => db.prepare(`SELECT DISTINCT productId FROM ${table}`).all())
  if (tables.has('restaurantCommercialSettings')) {
    rows.push(
      ...db
        .prepare(`
      SELECT DISTINCT property.value AS productId FROM restaurantCommercialSettings AS commercial,
        json_tree(CASE WHEN json_valid(commercial.settings) THEN commercial.settings ELSE '{}' END) AS property
      WHERE commercial.module = 'stock' AND property.key = 'productId' AND property.type = 'text'
    `)
        .all()
    )
  }
  return new Set(
    [...rows, ...draft].flatMap(({ productId }) =>
      typeof productId === 'string' ? [productId] : []
    )
  )
}

function linksToClose(db: Database, productIds: string, keeperId: string): SqliteRow[] | null {
  const active = db
    .prepare(`
    SELECT id, productId, supplierId, supplierProductId, kind, quantityPerPack, offerWhenLinked, provenance
    FROM restaurantProductOffers
    WHERE endedAt IS NULL AND productId IN (SELECT value FROM json_each(?))
    ORDER BY kind = 'exact' DESC, productId = ? DESC, provenance = 'manual' DESC, linkedAt, id
  `)
    .all(productIds, keeperId)
  const kept = new Map<string, SqliteRow>()
  const closed: SqliteRow[] = []
  for (const link of active) {
    const key = JSON.stringify([link.supplierId, link.supplierProductId])
    const previous = kept.get(key)
    if (!previous) {
      kept.set(key, link)
      continue
    }
    if (!compatibleOfferLinks(previous, link)) {
      return null
    }
    closed.push(link)
  }
  return closed
}

function compatibleOfferLinks(first: SqliteRow, second: SqliteRow): boolean {
  if (first.kind === second.kind && first.quantityPerPack !== second.quantityPerPack) {
    return false
  }
  try {
    return isSameStoreOfferPackaging(
      readPegolottiCatalogueProduct(first.offerWhenLinked),
      readPegolottiCatalogueProduct(second.offerWhenLinked)
    )
  } catch {
    return false
  }
}

function isCurrentAcceptedLink(db: Database, id: SqliteRow['id']): boolean {
  return Boolean(
    db
      .prepare(`
    SELECT 1 FROM restaurantProductProposalCandidates AS candidate
    JOIN restaurantProductProposalSets AS proposal
      ON proposal.uid = candidate.uid AND proposal.revision = candidate.revision
    WHERE candidate.acceptedLinkId = ? AND candidate.withdrawnAt IS NULL
    LIMIT 1
  `)
      .get(String(id))
  )
}

export function mergeRestaurantStoreProductGroup(
  db: Database,
  keeperId: string,
  sourceIds: readonly string[],
  reviewed = false,
  cause: RestaurantProductMergeCause = { origin: reviewed ? 'review' : 'consolidation' }
): boolean {
  const sources = withoutSeparatedSources(db, keeperId, [
    ...new Set(sourceIds.filter((id) => id !== keeperId))
  ])
  if (!sources.length) {
    return false
  }
  db.exec('SAVEPOINT restaurantStoreProductGroup')
  try {
    const merged = applyMerge(db, keeperId, sources, reviewed, cause)
    db.exec('RELEASE restaurantStoreProductGroup')
    return merged
  } catch (error) {
    db.exec('ROLLBACK TO restaurantStoreProductGroup; RELEASE restaurantStoreProductGroup')
    throw error
  }
}

function applyMerge(
  db: Database,
  keeperId: string,
  sources: string[],
  reviewed: boolean,
  cause: RestaurantProductMergeCause
): boolean {
  const group = [keeperId, ...sources]
  const productIds = JSON.stringify(group)
  const products = db
    .prepare(`
    SELECT unit FROM restaurantProducts WHERE mergedInto IS NULL AND id IN (SELECT value FROM json_each(?))
  `)
    .all(productIds)
  if (products.length !== group.length || new Set(products.map(({ unit }) => unit)).size !== 1) {
    return false
  }
  const tables = tableNames(db)
  const draft = tables.has('restaurantBasketDraft') ? draftNeeds(db) : []
  const protectedIds = protectedProductIds(db, tables, draft, reviewed)
  const activeCartIds = tables.has('restaurantBasketCartPlan')
    ? activeCartProductIds(db)
    : new Set<string>()
  if (sources.some((id) => protectedIds.has(id)) || group.some((id) => activeCartIds.has(id))) {
    return false
  }
  const pinned = new Set(draft.map(({ linkId }) => linkId))
  const closed = linksToClose(db, productIds, keeperId)
  if (
    !closed ||
    closed.some(
      ({ id, provenance }) =>
        pinned.has(id) || isCurrentAcceptedLink(db, id) || (reviewed && provenance === 'manual')
    )
  ) {
    return false
  }

  const now = new Date().toISOString()
  journalRestaurantProductMerge(
    db,
    keeperId,
    sources,
    closed.map(({ id }) => String(id)),
    now,
    cause
  )
  const closeLink = db.prepare('UPDATE restaurantProductOffers SET endedAt = ? WHERE id = ?')
  for (const { id } of closed) {
    closeLink.run(now, String(id))
  }
  const encoded = JSON.stringify(sources)
  if (reviewed) {
    db.prepare(`
      UPDATE restaurantProductDefaultReferences SET endedAt = ?
      WHERE productId IN (SELECT value FROM json_each(?)) AND endedAt IS NULL
    `).run(now, encoded)
    for (const table of ['restaurantProductDefaultReferences', 'restaurantRecipeNeedBindings']) {
      if (tables.has(table)) {
        db.prepare(`UPDATE ${table} SET productId = ?
          WHERE productId IN (SELECT value FROM json_each(?))`).run(keeperId, encoded)
      }
    }
  }
  db.prepare(`
    UPDATE restaurantProductOffers SET productId = ? WHERE productId IN (SELECT value FROM json_each(?))
  `).run(keeperId, encoded)
  db.prepare(`
    UPDATE restaurantPurchaseProductKeys SET productId = ? WHERE productId IN (SELECT value FROM json_each(?))
  `).run(keeperId, encoded)
  db.prepare(`
    UPDATE restaurantProducts SET mergedInto = ?
    WHERE id IN (SELECT value FROM json_each(?)) OR mergedInto IN (SELECT value FROM json_each(?))
  `).run(keeperId, encoded, encoded)
  return true
}
