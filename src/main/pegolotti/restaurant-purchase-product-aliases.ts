import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { readRestaurantOrderLineLinks } from './restaurant-order-line-links'
import { purchaseProductKey } from './restaurant-purchase-identity'
import { packIdentity, purchasePackSize } from './restaurant-purchase-packaging'
import { mergeRestaurantStoreProductGroup } from './restaurant-store-consolidation-write'
import { packagingEvidence } from './supplier-document-price-evidence'
import { merchandiseLinePositions } from './supplier-purchase-lineage'
import { readSupplierPurchases } from './supplier-purchase-documents'

type PurchaseAlias = {
  productId: string
  sourceKey: string
}

function normalizedPurchaseAlias(identity: string, unit: PegolottiStoreUnit, supplierId: unknown) {
  let source: unknown
  try {
    source = JSON.parse(identity)
  } catch {
    return null
  }
  if (
    !Array.isArray(source) ||
    source.length !== 6 ||
    typeof source[0] !== 'string' ||
    source[0] !== supplierId ||
    source[1] !== 'purchase' ||
    source[2] !== null ||
    source[3] !== null ||
    typeof source[4] !== 'string' ||
    typeof source[5] !== 'string' ||
    !source[5].trim()
  ) {
    return null
  }
  const pack = packagingEvidence(source[5])
  const current = purchasePackSize(pack)
  const normalized = packIdentity(pack)
  if (
    current.unit !== unit ||
    current.amount === null ||
    current.amount <= 0 ||
    current.pieces === null ||
    current.pieces <= 1 ||
    !normalized
  ) {
    return null
  }
  if (source[4] !== normalized) {
    let former: unknown
    try {
      former = JSON.parse(source[4])
    } catch {
      return null
    }
    if (
      !Array.isArray(former) ||
      former.length !== 3 ||
      former[0] !== unit ||
      typeof former[1] !== 'number' ||
      former[2] !== 1 ||
      Math.abs(former[1] * current.pieces - current.amount) > 0.000001
    ) {
      return null
    }
  }
  return JSON.stringify([...source.slice(0, 4), normalized, source[5]])
}

export function readRestaurantPurchaseProductAliasGroups(db: Database) {
  const rows = db
    .prepare(`
    SELECT product.id, product.unit, source.supplierId, source.identity
    FROM restaurantPurchaseProductKeys source JOIN restaurantProducts product ON product.id = source.productId
    WHERE product.mergedInto IS NULL AND product.nameOrigin = 'purchase'
      AND NOT EXISTS (SELECT 1 FROM restaurantProductOffers offer WHERE offer.productId = product.id)
      AND NOT EXISTS (
        SELECT 1 FROM restaurantProductProposalSets proposal
        JOIN restaurantProductProposalCandidates candidate
          ON candidate.uid = proposal.uid AND candidate.revision = proposal.revision
        WHERE proposal.productId = product.id
          AND (candidate.disposition IS NOT NULL OR candidate.withdrawnAt IS NOT NULL)
      )
    ORDER BY product.createdAt, product.id
  `)
    .all()
  const groups = new Map<string, PurchaseAlias[]>()
  for (const row of rows) {
    if (row.unit !== 'l' && row.unit !== 'kg' && row.unit !== 'piece') {
      continue
    }
    const sourceKey = String(row.identity)
    const normalizedKey = normalizedPurchaseAlias(sourceKey, row.unit, row.supplierId)
    if (normalizedKey) {
      const aliases = groups.get(normalizedKey) ?? []
      aliases.push({
        productId: String(row.id),
        sourceKey
      })
      groups.set(normalizedKey, aliases)
    }
  }
  const current = new Map<string, Set<string>>()
  const readBinding = readRestaurantOrderLineLinks(db)
  for (const { order } of readSupplierPurchases(db).purchases) {
    for (const { position, line } of merchandiseLinePositions(order)) {
      const key = purchaseProductKey(order.supplierId, line)
      if (!groups.has(key)) {
        continue
      }
      const binding = readBinding(order.supplierId, order.id, position, line)
      if (binding) {
        const products = current.get(key) ?? new Set<string>()
        products.add(binding.product.id)
        current.set(key, products)
      }
    }
  }
  return [...groups].flatMap(([key, aliases]) => {
    const keeper = aliases.find(
      (alias) => alias.sourceKey === key && current.get(key)?.has(alias.productId)
    )
    const sources = [...new Set(aliases.map(({ productId }) => productId))].filter(
      (productId) => productId !== keeper?.productId
    )
    return keeper && sources.length ? [{ keeperId: keeper.productId, sourceIds: sources }] : []
  })
}

export function consolidateRestaurantPurchaseProductAliases(db: Database): void {
  for (const { keeperId, sourceIds } of readRestaurantPurchaseProductAliasGroups(db)) {
    mergeRestaurantStoreProductGroup(db, keeperId, sourceIds, true, { origin: 'purchase-alias' })
  }
}
