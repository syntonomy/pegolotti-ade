import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  PEGOLOTTI_LOCAL_IDENTITY_POLICY,
  PEGOLOTTI_STORE_REVIEW_WORKFLOW,
  type PegolottiStoreProbableDuplicate
} from '../../shared/pegolotti-store-review'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { readRestaurantPurchaseProductCandidates } from './restaurant-purchase-product-candidates'
import { canonicalRestaurantProductId, readStoreProducts } from './restaurant-store-records'
import { orderCatalogueReferenceMaterial } from './supplier-order-catalogue-material-evidence'
import { catalogueProductGtins } from './supplier-catalogue-gtins'
import { restaurantProductIdentityOfferPredicate } from './restaurant-product-identity-offer'

export const localAssignmentSchema = z.object({
  articleId: z.string(),
  revision: z.string(),
  identityPolicy: z.number().int().nonnegative().default(0),
  relatedArticleIds: z.array(z.string()),
  pairKeys: z.record(z.string(), z.string())
})
export type LocalReviewAssignment = z.infer<typeof localAssignmentSchema>
const localReceiptSchema = z.object({
  articleId: z.string(),
  revision: z.string(),
  recordedAt: z.string(),
  identityPolicy: z.number().int().nonnegative().default(0),
  results: z.array(
    z.object({
      articleId: z.string(),
      outcome: z.enum(['merged', 'distinct', 'unresolved']),
      evidence: z.string(),
      pairId: z.string(),
      pairKey: z.string()
    })
  )
})
export type LocalReviewReceipt = z.infer<typeof localReceiptSchema>
export const localDigest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function readLocalAssignment(value: unknown): LocalReviewAssignment | null {
  const parsed = localAssignmentSchema.safeParse(
    typeof value === 'string' ? JSON.parse(value) : null
  )
  return parsed.success ? parsed.data : null
}

export function readLocalReceipts(value: unknown): LocalReviewReceipt[] {
  const parsed = z
    .array(localReceiptSchema)
    .safeParse(typeof value === 'string' ? JSON.parse(value) : [])
  return parsed.success ? parsed.data : []
}

export function readLocalReceipt(value: unknown, revision: string): LocalReviewReceipt | null {
  return readLocalReceipts(value).findLast((receipt) => receipt.revision === revision) ?? null
}

export function catalogueProductReviewFacts(product: PegolottiCatalogueProduct) {
  return {
    ...orderCatalogueReferenceMaterial({
      ...product,
      productId: product.id,
      gtins: catalogueProductGtins(product)
    }),
    description: product.description?.normalize('NFC').trim() ?? null,
    format: product.format ?? null,
    identity: product.identity ?? null,
    attributes: [...(product.attributes ?? [])]
      .filter(
        ({ name }) =>
          !/prix|price|stock|disponib|availability|remise|promotion|livraison|delivery/i.test(name)
      )
      .sort((a, b) => a.name.localeCompare(b.name) || a.value.localeCompare(b.value)),
    measurements: product.measurements ?? []
  }
}

export function localArticleFingerprint(
  db: Database,
  articleId: string,
  suppliers: readonly PegolottiLiveSupplierId[]
): string {
  const canonical = canonicalRestaurantProductId(db, articleId)
  const product = db
    .prepare('SELECT name, unit, nameOrigin FROM restaurantProducts WHERE id = ?')
    .get(canonical)
  const offers = db
    .prepare(`SELECT link.supplierId, link.supplierProductId, link.offerWhenLinked, current.document
    FROM restaurantProductOffers link LEFT JOIN supplierCatalogueProducts current
      ON current.supplierId = link.supplierId AND current.id = link.supplierProductId
    WHERE link.productId = ? AND link.supplierId IN (SELECT value FROM json_each(?))
      AND ${restaurantProductIdentityOfferPredicate}
    ORDER BY link.supplierId, link.supplierProductId, link.id`)
    .all(canonical, JSON.stringify(suppliers))
    .flatMap(({ supplierId, supplierProductId, offerWhenLinked, document }) => {
      const offer =
        typeof offerWhenLinked === 'string' ? readPegolottiCatalogueProduct(offerWhenLinked) : null
      const current = typeof document === 'string' ? readPegolottiCatalogueProduct(document) : null
      return [offer, current].flatMap((evidence) =>
        evidence
          ? [JSON.stringify([supplierId, supplierProductId, catalogueProductReviewFacts(evidence)])]
          : []
      )
    })
  const purchases = db
    .prepare(`SELECT identity FROM restaurantPurchaseProductKeys WHERE productId = ?
    AND (supplierId IS NULL OR supplierId IN (SELECT value FROM json_each(?))) ORDER BY identity`)
    .all(canonical, JSON.stringify(suppliers))
  const choices = db
    .prepare(`SELECT candidate.supplierId, candidate.supplierProductId, candidate.disposition, candidate.withdrawnAt
    FROM restaurantProductProposalCandidates candidate JOIN restaurantProductProposalSets proposal
      ON proposal.uid = candidate.uid AND proposal.revision = candidate.revision
    WHERE proposal.productId = ? AND candidate.supplierId IN (SELECT value FROM json_each(?))
      AND (candidate.disposition IN ('rejected', 'deferred') OR candidate.withdrawnAt IS NOT NULL)
    ORDER BY candidate.supplierId, candidate.supplierProductId`)
    .all(canonical, JSON.stringify(suppliers))
  return localDigest([
    PEGOLOTTI_STORE_REVIEW_WORKFLOW,
    canonical,
    product,
    [...new Set(offers)].sort(),
    purchases,
    choices
  ])
}

export function localPairIdentity(first: string, second: string): string {
  return localDigest([first, second].sort())
}

export function localPairKey(
  db: Database,
  first: string,
  second: string,
  suppliers: readonly PegolottiLiveSupplierId[]
): string {
  return localDigest(
    [first, second]
      .map((id) => [
        canonicalRestaurantProductId(db, id),
        localArticleFingerprint(db, id, suppliers)
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  )
}

export function readLocalReviewGraph(
  db: Database,
  scope: string,
  suppliers: readonly PegolottiLiveSupplierId[]
) {
  const allowed = db.prepare(`SELECT 1 FROM restaurantPurchaseProductKeys WHERE productId = ?
    AND supplierId IN (SELECT value FROM json_each(?)) UNION ALL
    SELECT 1 FROM restaurantProductOffers WHERE productId = ? AND supplierId IN (SELECT value FROM json_each(?)) LIMIT 1`)
  const sourced =
    db.prepare(`SELECT 1 FROM restaurantPurchaseProductKeys WHERE productId = ? AND supplierId IS NOT NULL
    UNION ALL SELECT 1 FROM restaurantProductOffers WHERE productId = ? LIMIT 1`)
  const encoded = JSON.stringify(suppliers)
  const products = readStoreProducts(db, '').filter(
    ({ id }) => allowed.get(id, encoded, id, encoded) || !sourced.get(id, id)
  )
  const facts = new Map(products.map(({ id }) => [id, localArticleFingerprint(db, id, suppliers)]))
  const pairs = new Map<string, { first: string; second: string; key: string }>()
  for (const product of products) {
    for (const candidate of readRestaurantPurchaseProductCandidates(db, {
      line: product,
      offer: null,
      unit: null
    })) {
      if (candidate.productId !== product.id && facts.has(candidate.productId)) {
        const [first, second] = [product.id, candidate.productId].sort()
        if (first && second) {
          pairs.set(localPairIdentity(first, second), {
            first,
            second,
            key: localDigest([
              [first, facts.get(first)],
              [second, facts.get(second)]
            ])
          })
        }
      }
    }
  }
  // Pair keys digest both articles' facts, so a receipt from an earlier supplier list still applies.
  const receipts = db
    .prepare(`SELECT localReceipt FROM restaurantProductReviewArticles
    WHERE localReceipt IS NOT NULL AND (scope = ?1 OR (json_valid(scope) AND json_valid(?1)
      AND json_extract(scope, '$[1]') = json_extract(?1, '$[1]')))`)
    .all(scope)
    .flatMap(({ localReceipt }) => readLocalReceipts(localReceipt))
    .sort(
      (first, second) =>
        first.recordedAt.localeCompare(second.recordedAt) ||
        first.identityPolicy - second.identityPolicy ||
        first.revision.localeCompare(second.revision)
    )
  const latest = new Map<
    string,
    { receipt: LocalReviewReceipt; result: LocalReviewReceipt['results'][number] }
  >()
  for (const receipt of receipts) {
    for (const result of receipt.results) {
      latest.set(result.pairKey, { receipt, result })
    }
  }
  const covered = new Map<string, LocalReviewReceipt['results'][number]>()
  const merged = new Set<string>()
  for (const { receipt, result } of latest.values()) {
    if (
      result.outcome === 'unresolved' &&
      receipt.identityPolicy < PEGOLOTTI_LOCAL_IDENTITY_POLICY
    ) {
      continue
    }
    covered.set(result.pairKey, result)
    if (
      result.outcome === 'merged' &&
      canonicalRestaurantProductId(db, receipt.articleId) ===
        canonicalRestaurantProductId(db, result.articleId)
    ) {
      merged.add(result.pairId)
    }
  }
  const pending = new Map<string, { articleId: string; key: string }[]>()
  let completed = 0
  let unresolved = 0
  const names = new Map(products.map(({ id, name }) => [id, name]))
  const probableDuplicates: PegolottiStoreProbableDuplicate[] = []
  for (const { first, second, key } of pairs.values()) {
    const receipt = covered.get(key)
    if (receipt) {
      completed++
      if (receipt.outcome === 'unresolved') {
        unresolved++
        probableDuplicates.push({
          articles: [first, second].map((id) => ({ id, name: names.get(id) ?? id })),
          evidence: receipt.evidence
        })
      }
    } else {
      for (const [subject, neighbour] of [
        [first, second],
        [second, first]
      ]) {
        if (subject && neighbour) {
          pending.set(subject, [...(pending.get(subject) ?? []), { articleId: neighbour, key }])
        }
      }
    }
  }
  const assignments = new Map<string, LocalReviewAssignment>()
  for (const [articleId, neighbours] of pending) {
    const selected = neighbours.sort((a, b) => a.articleId.localeCompare(b.articleId)).slice(0, 8)
    assignments.set(articleId, {
      articleId,
      identityPolicy: PEGOLOTTI_LOCAL_IDENTITY_POLICY,
      revision: localDigest([
        PEGOLOTTI_STORE_REVIEW_WORKFLOW,
        PEGOLOTTI_LOCAL_IDENTITY_POLICY,
        articleId,
        selected
      ]),
      relatedArticleIds: selected.map((neighbour) => neighbour.articleId),
      pairKeys: Object.fromEntries(
        selected.map((neighbour) => [neighbour.articleId, neighbour.key])
      )
    })
  }
  return {
    assignments,
    articleIds: products.map(({ id }) => id),
    participants: [...new Set([...pairs.values()].flatMap(({ first, second }) => [first, second]))],
    progress: {
      total: pairs.size + merged.size,
      completed: completed + merged.size,
      pending: pairs.size - completed,
      unresolved,
      ...(probableDuplicates.length && { probableDuplicates: probableDuplicates.slice(0, 20) })
    }
  }
}
