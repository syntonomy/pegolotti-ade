import { randomUUID } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiBasketCartApplication,
  PegolottiBasketCartConfirmation,
  PegolottiBasketCartReviewRequest
} from '../../shared/pegolotti-basket-carts'
import type Database from '../sqlite/sync-database'

import type { SavedBasketCartPlan, BasketCartTarget } from './basket-cart-plan'

export {
  basketCartDispatchLines,
  canDispatchBasketCartPlan,
  prepareBasketCartPlan
} from './basket-cart-plan'
export type {
  SavedBasketCartPlan,
  BasketCartTarget,
  BasketCartCandidate,
  BasketCartQuote
} from './basket-cart-plan'

type WithDatabase = <T>(work: (db: Database) => T) => T

export function initializePegolottiBasketCartApplication(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantBasketCartPlan (
      singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
      planId TEXT NOT NULL,
      document TEXT NOT NULL CHECK(json_valid(document)),
      application TEXT CHECK(application IS NULL OR json_valid(application))
    );
    CREATE TABLE IF NOT EXISTS restaurantBasketUnverifiedCartWrites (
      supplierId TEXT NOT NULL, supplierProductId TEXT NOT NULL,
      packs REAL NOT NULL CHECK(packs > 0),
      PRIMARY KEY (supplierId, supplierProductId)
    );
  `)
}

export function clearPegolottiBasketCartPlan(db: Database): void {
  db.prepare('DELETE FROM restaurantBasketCartPlan WHERE singleton = 1').run()
}

export class BasketCartApplicationStore {
  private currentReviewId?: string
  private review?: PegolottiBasketCartReviewRequest & {
    id: string
    expiresAt: number
    fingerprints: ReadonlyMap<PegolottiLiveSupplierId, string>
  }

  constructor(private readonly withDatabase: WithDatabase) {}

  beginReview(): (
    scope: PegolottiBasketCartReviewRequest,
    expiresAt: number,
    fingerprints: ReadonlyMap<PegolottiLiveSupplierId, string>
  ) => { id: string; expiresAt: number } {
    const id = this.beginReviewToken()
    return (scope, expiresAt, fingerprints) => this.issueReview(id, scope, expiresAt, fingerprints)
  }

  beginReviewToken(): string {
    const id = randomUUID()
    this.currentReviewId = id
    this.review = undefined
    return id
  }

  issueReview(
    id: string,
    scope: PegolottiBasketCartReviewRequest,
    expiresAt: number,
    fingerprints: ReadonlyMap<PegolottiLiveSupplierId, string>
  ): { id: string; expiresAt: number } {
    if (this.currentReviewId !== id) {
      throw new Error('Une autre vérification des paniers est en cours.')
    }
    this.review = { ...scope, id, expiresAt, fingerprints }
    return { id, expiresAt }
  }

  consumeReview({
    profileId,
    planId,
    confirmationId
  }: PegolottiBasketCartConfirmation): ReadonlyMap<PegolottiLiveSupplierId, string> {
    const review = this.review
    if (
      !review ||
      review.id !== confirmationId ||
      review.profileId !== profileId ||
      review.planId !== planId ||
      review.expiresAt <= Date.now()
    ) {
      throw new Error('Vérifie de nouveau les paniers avant de confirmer.')
    }
    this.review = undefined
    this.currentReviewId = undefined
    return review.fingerprints
  }

  private write(work: (db: Database) => void): void {
    this.withDatabase((db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        work(db)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
  }

  read(): SavedBasketCartPlan | null {
    return this.withDatabase((db) => {
      const row = db
        .prepare(
          'SELECT planId, document, application FROM restaurantBasketCartPlan WHERE singleton = 1'
        )
        .get()
      if (typeof row?.planId !== 'string' || typeof row.document !== 'string') {
        return null
      }
      const plan = JSON.parse(row.document) as Omit<SavedBasketCartPlan, 'id' | 'application'>
      const application =
        typeof row.application === 'string'
          ? (JSON.parse(row.application) as PegolottiBasketCartApplication)
          : null
      return { ...plan, id: row.planId, application }
    })
  }

  save({ id, ...document }: Omit<SavedBasketCartPlan, 'application'>): void {
    this.withDatabase((db) =>
      db
        .prepare(`INSERT INTO restaurantBasketCartPlan VALUES (1, ?, ?, NULL)
      ON CONFLICT(singleton) DO UPDATE SET planId = excluded.planId, document = excluded.document, application = NULL`)
        .run(id, JSON.stringify(document))
    )
  }

  current(id: string): boolean {
    return this.withDatabase((db) =>
      Boolean(
        db
          .prepare('SELECT 1 FROM restaurantBasketCartPlan WHERE singleton = 1 AND planId = ?')
          .get(id)
      )
    )
  }

  saveApplication(planId: string, application: PegolottiBasketCartApplication): void {
    this.withDatabase((db) =>
      db
        .prepare(
          'UPDATE restaurantBasketCartPlan SET application = ? WHERE singleton = 1 AND planId = ?'
        )
        .run(JSON.stringify(application), planId)
    )
  }

  pending({ supplierId, supplierProductId }: BasketCartTarget): BasketCartTarget | null {
    return this.withDatabase((db) => {
      const row = db
        .prepare(
          'SELECT packs FROM restaurantBasketUnverifiedCartWrites WHERE supplierId = ? AND supplierProductId = ?'
        )
        .get(supplierId, supplierProductId)
      return typeof row?.packs === 'number'
        ? { supplierId, supplierProductId, packs: row.packs }
        : null
    })
  }

  reserveWrite(planId: string, { supplierId, supplierProductId, packs }: BasketCartTarget): void {
    this.write((db) => {
      const recorded = db
        .prepare(`INSERT INTO restaurantBasketUnverifiedCartWrites(supplierId, supplierProductId, packs)
        SELECT ?, ?, ? FROM restaurantBasketCartPlan WHERE singleton = 1 AND planId = ?
        ON CONFLICT(supplierId, supplierProductId) DO NOTHING`)
        .run(supplierId, supplierProductId, packs, planId)
      if (recorded.changes === 0) {
        throw new Error('Une modification de ce panier est déjà à vérifier.')
      }
      db.prepare(`UPDATE restaurantBasketCartPlan SET application = json_set(
        COALESCE(application, '{"confirmed":[]}'), '$.status', 'partial', '$.supplierId', ?, '$.issue', ?)
        WHERE singleton = 1 AND planId = ?`).run(
        supplierId,
        'Une modification du panier attend confirmation. Reprends pour vérifier la quantité.',
        planId
      )
    })
  }

  recordVerified(
    planId: string,
    confirmed: PegolottiBasketCartApplication['confirmed'],
    observed: BasketCartTarget
  ): void {
    this.write((db) => {
      const application = { status: 'partial', confirmed } satisfies PegolottiBasketCartApplication
      const updated = db
        .prepare(
          'UPDATE restaurantBasketCartPlan SET application = ? WHERE singleton = 1 AND planId = ?'
        )
        .run(JSON.stringify(application), planId)
      if (updated.changes === 0) {
        throw new Error('La préparation active a changé.')
      }
      db.prepare(`DELETE FROM restaurantBasketUnverifiedCartWrites WHERE supplierId = ?
        AND supplierProductId = ? AND packs = ?`).run(
        observed.supplierId,
        observed.supplierProductId,
        observed.packs
      )
    })
  }
}
