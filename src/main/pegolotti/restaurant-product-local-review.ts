import { z } from 'zod'
import type {
  PegolottiStoreArticleReviewContext,
  PegolottiStoreReviewArticleRead,
  PegolottiStoreReviewConclusion
} from '../../shared/pegolotti-store-review'
import type Database from '../sqlite/sync-database'
import type { ProductReviewMaterial, ProductReviewDelivery } from './restaurant-product-review-work'
import { canonicalRestaurantProductId } from './restaurant-store-records'
import {
  localPairIdentity,
  localPairKey,
  localArticleFingerprint,
  readLocalAssignment,
  readLocalReceipt,
  readLocalReceipts,
  type LocalReviewReceipt
} from './restaurant-product-local-candidates'

const readIds = (value: unknown) =>
  z.array(z.string()).parse(typeof value === 'string' ? JSON.parse(value) : [])

export function readLocalReviewArticle(
  db: Database,
  material: ProductReviewMaterial,
  articleId: string,
  context?: PegolottiStoreArticleReviewContext
): PegolottiStoreReviewArticleRead | null {
  const targetId = context?.articleId ?? articleId
  const row = db
    .prepare(`SELECT phase, assigned, localAssignment, localReads, localReadFacts, publicationError FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ?`)
    .get(material.scope, material.revision, targetId)
  if (!context && row?.phase !== 'local-duplicates') {
    return null
  }
  const assignment = readLocalAssignment(row?.localAssignment)
  const valid =
    row?.assigned === 1 &&
    (!context || context.revision === material.revision) &&
    (row.phase !== 'local-duplicates' ||
      (assignment && (!context || context.localRevision === assignment.revision)))
  if (!valid) {
    return {
      revision: material.revision,
      searches: [],
      superseded: true,
      nextAction: 'finish-turn-and-yield-to-current-work'
    }
  }
  if (row.phase !== 'local-duplicates' || !assignment) {
    return targetId === articleId
      ? null
      : { revision: material.revision, searches: [], comparison: true }
  }
  const requested = canonicalRestaurantProductId(db, articleId)
  const members = [assignment.articleId, ...assignment.relatedArticleIds].filter(
    (id) => canonicalRestaurantProductId(db, id) === requested
  )
  const reads = [...new Set([...readIds(row.localReads), ...members])]
  const facts = z
    .record(z.string(), z.string())
    .parse(typeof row.localReadFacts === 'string' ? JSON.parse(row.localReadFacts) : {})
  for (const id of members) {
    facts[id] = localArticleFingerprint(db, id, material.localSuppliers)
  }
  db.prepare(`UPDATE restaurantProductReviewArticles SET localReads = ?, articleReadAt = coalesce(articleReadAt, ?)
    , localReadFacts = ?
    WHERE scope = ? AND revision = ? AND productId = ? AND assigned = 1`).run(
    JSON.stringify(reads),
    new Date().toISOString(),
    JSON.stringify(facts),
    material.scope,
    material.revision,
    targetId
  )
  return {
    revision: material.revision,
    phase: 'local-duplicates',
    localRevision: assignment.revision,
    relatedArticleIds: assignment.relatedArticleIds,
    searches: [],
    publicationError: typeof row.publicationError === 'string' ? row.publicationError : null,
    ...(targetId !== articleId && { comparison: true })
  }
}

export function completeLocalProductReview(
  db: Database,
  material: ProductReviewMaterial,
  conclusion: PegolottiStoreReviewConclusion
): void {
  const row = db
    .prepare(`SELECT phase, localAssignment, localReads, localReadFacts, publicationError FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ? AND assigned = 1`)
    .get(material.scope, material.revision, conclusion.articleId)
  const assignment = readLocalAssignment(row?.localAssignment)
  if (
    row?.phase !== 'local-duplicates' ||
    !assignment ||
    assignment.revision !== conclusion.localRevision
  ) {
    throw new Error('Relis la famille locale et sa révision avant de conclure ses rapprochements.')
  }
  if (typeof row.publicationError === 'string') {
    throw new Error(`Le rapprochement doit être repris avant de conclure : ${row.publicationError}`)
  }
  const reads = new Set(readIds(row.localReads))
  const facts = z
    .record(z.string(), z.string())
    .parse(typeof row.localReadFacts === 'string' ? JSON.parse(row.localReadFacts) : {})
  const results = conclusion.results ?? []
  const ids = results.map((result) => result.articleId)
  if (
    ![assignment.articleId, ...assignment.relatedArticleIds].every((id) => reads.has(id)) ||
    new Set(ids).size !== ids.length ||
    JSON.stringify([...ids].sort()) !== JSON.stringify([...assignment.relatedArticleIds].sort())
  ) {
    throw new Error('Lis chaque article voisin et enregistre une décision explicite pour chacun.')
  }
  const canonical = canonicalRestaurantProductId(db, assignment.articleId)
  const receipt: LocalReviewReceipt = {
    articleId: assignment.articleId,
    revision: assignment.revision,
    recordedAt: new Date().toISOString(),
    identityPolicy: assignment.identityPolicy,
    results: results.map((result) => {
      const peer = canonicalRestaurantProductId(db, result.articleId)
      if (
        result.evidence.trim().length < 10 ||
        !['merged', 'distinct', 'unresolved'].includes(result.outcome)
      ) {
        throw new Error('Chaque rapprochement local exige une décision et ses preuves.')
      }
      const merged =
        canonical === peer &&
        Boolean(db.prepare('SELECT 1 FROM restaurantProducts WHERE id = ?').get(canonical))
      if ((result.outcome === 'merged') !== merged) {
        throw new Error(
          'La fusion annoncée doit être confirmée par les articles canoniques de Mon magasin.'
        )
      }
      if (
        !merged &&
        [assignment.articleId, result.articleId].some(
          (id) => facts[id] !== localArticleFingerprint(db, id, material.localSuppliers)
        )
      ) {
        throw new Error(
          'Les faits de cette famille ont changé : relis ses articles avant de conclure.'
        )
      }
      return {
        ...result,
        evidence: result.evidence.trim(),
        pairId: localPairIdentity(assignment.articleId, result.articleId),
        pairKey: localPairKey(db, canonical, peer, material.localSuppliers)
      }
    })
  }
  for (const id of new Set([assignment.articleId, canonical])) {
    const saved = db
      .prepare(
        'SELECT localReceipt FROM restaurantProductReviewArticles WHERE scope = ? AND productId = ?'
      )
      .get(material.scope, id)
    const receipts = [
      ...readLocalReceipts(saved?.localReceipt).filter(
        (entry) => entry.revision !== receipt.revision
      ),
      receipt
    ]
    db.prepare(`INSERT INTO restaurantProductReviewArticles(scope, productId, revision, localReceipt)
      VALUES (?, ?, ?, ?) ON CONFLICT(scope, productId) DO UPDATE SET
      localReceipt = excluded.localReceipt, lastError = NULL, retryAt = 0`).run(
      material.scope,
      id,
      material.revision,
      JSON.stringify(receipts)
    )
  }
}

export function recordLocalReviewPublication(
  db: Database,
  material: ProductReviewMaterial,
  articleId: string,
  error: string | null
): void {
  const rows = db
    .prepare(`SELECT productId, localAssignment, localPublicationErrors FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND assigned = 1 AND phase = 'local-duplicates'`)
    .all(material.scope, material.revision)
  const canonical = canonicalRestaurantProductId(db, articleId)
  for (const row of rows) {
    const assignment = readLocalAssignment(row.localAssignment)
    if (
      !assignment ||
      ![assignment.articleId, ...assignment.relatedArticleIds].some(
        (id) => canonicalRestaurantProductId(db, id) === canonical
      )
    ) {
      continue
    }
    const errors = z
      .record(z.string(), z.string())
      .parse(
        typeof row.localPublicationErrors === 'string' ? JSON.parse(row.localPublicationErrors) : {}
      )
    for (const key of Object.keys(errors)) {
      if (canonicalRestaurantProductId(db, key) === canonical) {
        delete errors[key]
      }
    }
    if (error) {
      errors[canonical] = error.slice(0, 1000)
    }
    const message = Object.values(errors).join('\n') || null
    db.prepare(`UPDATE restaurantProductReviewArticles SET localPublicationErrors = ?, publicationError = ?, lastError = ?
      WHERE scope = ? AND revision = ? AND productId = ?`).run(
      JSON.stringify(errors),
      message,
      message,
      material.scope,
      material.revision,
      row.productId
    )
  }
}

export function hasProductReviewResult(db: Database, delivery: ProductReviewDelivery): boolean {
  const row = db
    .prepare(`SELECT completedAt, phase, localAssignment, localReceipt FROM restaurantProductReviewArticles
    WHERE scope = ? AND revision = ? AND productId = ?`)
    .get(delivery.scope, delivery.revision, delivery.article.id)
  return delivery.phase === 'local-duplicates'
    ? Boolean(
        delivery.localRevision &&
        readLocalAssignment(row?.localAssignment)?.revision === delivery.localRevision &&
        readLocalReceipt(row?.localReceipt, delivery.localRevision)
      )
    : row?.phase !== 'local-duplicates' && row?.completedAt != null
}
