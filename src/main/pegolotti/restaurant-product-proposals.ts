import { createHash } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiStoreOfferInput,
  PegolottiStoreProposalDecision,
  PegolottiStoreProposalKind
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import type { ReviewedStoreMatch } from './restaurant-product-reviewed-matches'
import { applyReviewedRestaurantMatches } from './restaurant-product-match-application'
import {
  completedProductProposalQuery as unsynchronized,
  readCompletableNativeProductProposals,
  decideRestaurantProductProposal,
  readPendingRestaurantProductProposals,
  readRestaurantProductProposalReview
} from './restaurant-product-proposal-review'

export type RestaurantProductProposalCandidate = {
  supplierId: PegolottiLiveSupplierId
  supplierProductId: string
  kind: PegolottiStoreProposalKind
  evidence: string
}

type ProposalSetInput = {
  uid: string
  botId: string
  productId: string
  candidates: readonly RestaurantProductProposalCandidate[]
  newItem: boolean
  publicationBaseEvent?: number
}

export type ProductProposalCompletion = {
  uid: string
  botId: string
  productId: string
  revision: number
  nativeVersion: number
}

export function initializeRestaurantProductProposals(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantProductProposalSets (
      uid TEXT PRIMARY KEY,
      botId TEXT NOT NULL,
      productId TEXT NOT NULL REFERENCES restaurantProducts(id),
      revision INTEGER NOT NULL,
      fingerprint TEXT NOT NULL,
      completeAutomatically INTEGER NOT NULL CHECK (completeAutomatically IN (0, 1)),
      publicationBaseEvent INTEGER,
      nativeVersion INTEGER,
      synchronized INTEGER NOT NULL DEFAULT 0 CHECK (synchronized IN (0, 1))
    );
    CREATE INDEX IF NOT EXISTS restaurantProductProposalSetsByProduct
      ON restaurantProductProposalSets (productId, uid);
    CREATE TABLE IF NOT EXISTS restaurantProductProposalCandidates (
      uid TEXT NOT NULL REFERENCES restaurantProductProposalSets(uid),
      revision INTEGER NOT NULL,
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      supplierProductId TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('identique', 'autre_conditionnement', 'alternative')),
      evidence TEXT NOT NULL,
      acceptedLinkId TEXT REFERENCES restaurantProductOffers(id),
      withdrawnAt TEXT,
      disposition TEXT CHECK (disposition IN ('rejected', 'deferred')),
      decidedAt TEXT,
      PRIMARY KEY (uid, revision, supplierId, supplierProductId)
    );
    CREATE INDEX IF NOT EXISTS restaurantProductProposalCandidatesByOffer
      ON restaurantProductProposalCandidates (supplierId, supplierProductId);
    CREATE INDEX IF NOT EXISTS restaurantProductProposalCandidatesByLink
      ON restaurantProductProposalCandidates (acceptedLinkId) WHERE acceptedLinkId IS NOT NULL;
  `)
  const columns = db.prepare('PRAGMA table_info(restaurantProductProposalCandidates)').all()
  if (!columns.some(({ name }) => name === 'disposition')) {
    db.exec(`
      ALTER TABLE restaurantProductProposalCandidates ADD COLUMN disposition TEXT
        CHECK (disposition IN ('rejected', 'deferred'));
    `)
  }
  if (!columns.some(({ name }) => name === 'decidedAt')) {
    db.exec('ALTER TABLE restaurantProductProposalCandidates ADD COLUMN decidedAt TEXT')
  }
  if (
    !db
      .prepare('PRAGMA table_info(restaurantProductProposalSets)')
      .all()
      .some(({ name }) => name === 'publicationBaseEvent')
  ) {
    db.exec('ALTER TABLE restaurantProductProposalSets ADD COLUMN publicationBaseEvent INTEGER')
  }
}

export function acceptRestaurantProductProposal(
  db: Database,
  { productId, supplierId, supplierProductId }: PegolottiStoreOfferInput,
  linkId: string,
  automatic = false
): void {
  db.prepare(`
    UPDATE restaurantProductProposalCandidates AS candidate
    SET acceptedLinkId = ?, disposition = NULL, decidedAt = ?
    WHERE supplierId = ? AND supplierProductId = ? AND acceptedLinkId IS NULL
      AND disposition IS NOT 'rejected'
      AND (? = 0 OR (disposition IS NULL AND withdrawnAt IS NULL))
      AND EXISTS (
        SELECT 1 FROM restaurantProductProposalSets AS proposal
        WHERE proposal.uid = candidate.uid AND
          COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = proposal.productId), proposal.productId) = ?
          AND proposal.revision = candidate.revision
      )
  `).run(
    linkId,
    new Date().toISOString(),
    supplierId,
    supplierProductId,
    Number(automatic),
    productId
  )
}

export function withdrawRestaurantProductProposal(
  db: Database,
  linkId: string,
  endedAt: string
): void {
  db.prepare(`
    UPDATE restaurantProductProposalCandidates SET withdrawnAt = ?
    WHERE acceptedLinkId = ? AND withdrawnAt IS NULL
  `).run(endedAt, linkId)
}

export class RestaurantProductProposals {
  constructor(
    private readonly withDatabase: <T>(work: (db: Database) => T) => T,
    private readonly onRejection: () => void
  ) {}

  record({ uid, botId, productId, candidates, newItem, publicationBaseEvent }: ProposalSetInput) {
    if (!candidates.length) {
      throw new Error('Une proposition doit contenir une référence.')
    }
    const ordered = candidates.toSorted(
      (first, second) =>
        first.supplierId.localeCompare(second.supplierId) ||
        first.supplierProductId.localeCompare(second.supplierProductId)
    )
    const fingerprint = createHash('sha256').update(JSON.stringify(ordered)).digest('hex')
    return this.withDatabase((db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const previous = db
          .prepare(`
          SELECT botId, productId, revision, fingerprint, completeAutomatically,
            publicationBaseEvent, nativeVersion
          FROM restaurantProductProposalSets WHERE uid = ?
        `)
          .get(uid)
        const canonical = (id: unknown) =>
          db
            .prepare('SELECT COALESCE(mergedInto, id) AS id FROM restaurantProducts WHERE id = ?')
            .get(String(id))?.id ?? String(id)
        if (
          previous &&
          (previous.botId !== botId || canonical(previous.productId) !== canonical(productId))
        ) {
          throw new Error('Cette proposition est rattachée à un autre article.')
        }
        const completeAutomatically = previous ? previous.completeAutomatically === 1 : newItem
        const unchanged = previous?.fingerprint === fingerprint
        const revision = Number(previous?.revision ?? 0) + Number(!unchanged)
        const baseEvent = unchanged ? previous?.publicationBaseEvent : publicationBaseEvent
        if (!unchanged) {
          db.prepare(`
            INSERT INTO restaurantProductProposalSets
              (uid, botId, productId, revision, fingerprint, completeAutomatically, publicationBaseEvent)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(uid) DO UPDATE SET revision = excluded.revision,
              fingerprint = excluded.fingerprint, publicationBaseEvent = excluded.publicationBaseEvent,
              nativeVersion = NULL, synchronized = 0
          `).run(
            uid,
            botId,
            productId,
            revision,
            fingerprint,
            Number(completeAutomatically),
            baseEvent ?? null
          )
          const insert = db.prepare(`
            INSERT INTO restaurantProductProposalCandidates
              (uid, revision, supplierId, supplierProductId, kind, evidence, disposition, decidedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `)
          const previousDecision = db.prepare(`
            SELECT disposition, decidedAt FROM restaurantProductProposalCandidates
            WHERE uid = ? AND supplierId = ? AND supplierProductId = ?
            ORDER BY revision DESC LIMIT 1
          `)
          for (const candidate of ordered) {
            const decision = previousDecision.get(
              uid,
              candidate.supplierId,
              candidate.supplierProductId
            )
            insert.run(
              uid,
              revision,
              candidate.supplierId,
              candidate.supplierProductId,
              candidate.kind,
              candidate.evidence,
              decision?.disposition ?? null,
              decision?.disposition ? (decision.decidedAt ?? null) : null
            )
          }
        }
        db.exec('COMMIT')
        return {
          revision,
          changed: !unchanged,
          completeAutomatically,
          publicationBaseEvent: typeof baseEvent === 'number' ? baseEvent : null,
          nativeVersion:
            unchanged && typeof previous?.nativeVersion === 'number'
              ? previous.nativeVersion
              : null,
          candidates: ordered
        }
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
  }

  readonly review = (uid: string) =>
    this.withDatabase((db) => readRestaurantProductProposalReview(db, uid))

  applyReviewed(uid: string, revision: number, matches: readonly ReviewedStoreMatch[]) {
    const result = this.withDatabase((db) =>
      applyReviewedRestaurantMatches(db, uid, revision, matches)
    )
    this.onRejection()
    return result
  }

  pendingForProduct(productId: string): string[] {
    return this.pendingForProducts([productId]).map(({ uid }) => uid)
  }

  pendingForProducts(productIds: readonly string[]) {
    return this.withDatabase((db) => readPendingRestaurantProductProposals(db, productIds))
  }

  readonly decide = (input: PegolottiStoreProposalDecision): void => {
    this.withDatabase((db) => decideRestaurantProductProposal(db, input))
    if (input.decision === 'rejected') {
      this.onRejection()
    }
  }

  bindNativeVersion(uid: string, revision: number, version: number): boolean {
    return this.withDatabase(
      (db) =>
        db
          .prepare(`
      UPDATE restaurantProductProposalSets SET nativeVersion = ?
      WHERE uid = ? AND revision = ? AND nativeVersion IS NULL
    `)
          .run(version, uid, revision).changes === 1
    )
  }

  pendingNativeItems(productId?: string): string[] {
    return this.withDatabase((db) => readCompletableNativeProductProposals(db, productId))
  }

  completion(uid: string): ProductProposalCompletion | null {
    return this.withDatabase((db) => {
      const row = db
        .prepare(`
        SELECT proposal.uid, proposal.botId, proposal.productId, proposal.revision,
          proposal.nativeVersion ${unsynchronized}
        AND proposal.uid = ? AND proposal.nativeVersion IS NOT NULL
      `)
        .get(uid)
      return row
        ? {
            uid: String(row.uid),
            botId: String(row.botId),
            productId: String(row.productId),
            revision: Number(row.revision),
            nativeVersion: Number(row.nativeVersion)
          }
        : null
    })
  }

  synchronized({ uid, revision, nativeVersion }: ProductProposalCompletion): void {
    this.withDatabase((db) =>
      db
        .prepare(`
      UPDATE restaurantProductProposalSets SET synchronized = 1
      WHERE uid = ? AND revision = ? AND nativeVersion = ?
    `)
        .run(uid, revision, nativeVersion)
    )
  }
}
