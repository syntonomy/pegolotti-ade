import { randomUUID } from 'node:crypto'
import {
  pegolottiBuildSourceRef,
  type PegolottiDesktopSourceReview
} from '../../shared/pegolotti-maintenance-validation'
import type Database from '../sqlite/sync-database'
import {
  candidateSchema,
  isCoherentMaintenanceCandidate,
  launchOriginSchema,
  maintenanceDeliveryStage,
  maintenanceIdentity as identity,
  probeOutcomeSchema,
  receiptSchema,
  reviewSchema,
  scopeSchema,
  type MaintenanceCandidate as Candidate,
  type MaintenanceLaunchOrigin as LaunchOrigin,
  type MaintenanceProbeOutcome as ProbeOutcome,
  type MaintenanceReceipt as Receipt,
  type MaintenanceScope as Scope,
  type MaintenanceSourceReview as SourceReview,
  type MaintenanceValidationProof
} from './maintenance-delivery-evidence'

type StoredReceipt = { receipt: Receipt; document: string }

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function scopeKey(scope: Scope): string {
  const { profileId, incidentId, taskId, dispatchId } = scopeSchema.parse(scope)
  return JSON.stringify([profileId, incidentId, taskId, dispatchId])
}

function storedReceipt(row: { document?: unknown } | undefined): StoredReceipt | null {
  if (typeof row?.document !== 'string') {
    return null
  }
  return { document: row.document, receipt: receiptSchema.parse(JSON.parse(row.document)) }
}

export function initializeMaintenanceDeliveryJournal(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS pegolottiMaintenanceDelivery (
      scopeKey TEXT PRIMARY KEY, profileId TEXT NOT NULL,
      active INTEGER NOT NULL CHECK(active IN (0, 1)),
      document TEXT NOT NULL CHECK(json_valid(document))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS pegolottiMaintenanceDeliveryActive
      ON pegolottiMaintenanceDelivery(profileId) WHERE active = 1;
    CREATE TABLE IF NOT EXISTS pegolottiMaintenanceSourceReview (
      scopeKey TEXT PRIMARY KEY, review TEXT NOT NULL CHECK(json_valid(review))
    );
  `)
}

export class MaintenanceDeliveryJournal {
  constructor(private readonly withDatabase: <T>(read: (db: Database) => T) => T) {}

  read(scope: Scope): Receipt | null {
    return this.storedReceipt(scope)?.receipt ?? null
  }

  readActive(profileId: string): Receipt | null {
    const id = identity.parse(profileId)
    return this.withDatabase(
      (db) =>
        storedReceipt(
          db
            .prepare(
              'SELECT document FROM pegolottiMaintenanceDelivery WHERE profileId = ? AND active = 1'
            )
            .get(id)
        )?.receipt ?? null
    )
  }

  readSourceReview(scope: Scope): PegolottiDesktopSourceReview | null {
    return this.withDatabase((db) => {
      const key = scopeKey(scope)
      const row = db
        .prepare(
          `SELECT source.review, delivery.document FROM pegolottiMaintenanceSourceReview AS source
           LEFT JOIN pegolottiMaintenanceDelivery AS delivery USING (scopeKey)
           WHERE source.scopeKey = ?`
        )
        .get(key)
      if (typeof row?.review !== 'string') {
        return null
      }
      const review = reviewSchema.parse(JSON.parse(row.review))
      if (scopeKey(review.scope) !== key) {
        return null
      }
      const { source, incidentBuild } = review
      const sourceRef = pegolottiBuildSourceRef(incidentBuild)
      const receipt = storedReceipt(row)?.receipt
      const matchingReceipt = receipt && same(reviewSchema.parse(receipt), review) ? receipt : null
      const signedVersions = matchingReceipt?.validation.signedVersions
      return {
        status: 'desktop-source-reviewed',
        incidentBuild,
        source,
        reportedCommitMatchesBase: Boolean(sourceRef && source.baseCommit.startsWith(sourceRef)),
        delivery: matchingReceipt ? maintenanceDeliveryStage(matchingReceipt) : null,
        ...(signedVersions && matchingReceipt?.validation.signedProofSha256
          ? { signedVersions }
          : {})
      }
    })
  }

  recordSourceReview(request: SourceReview): PegolottiDesktopSourceReview {
    const review = reviewSchema.parse(request)
    this.withDatabase((db) =>
      db
        .prepare(
          `INSERT INTO pegolottiMaintenanceSourceReview(scopeKey, review) VALUES (?, ?)
           ON CONFLICT(scopeKey) DO UPDATE SET review = excluded.review`
        )
        .run(scopeKey(review.scope), JSON.stringify(review))
    )
    return this.readSourceReview(review.scope)!
  }

  recordValidation(request: Candidate, hostProof: MaintenanceValidationProof): Receipt {
    const target = candidateSchema.parse(request)
    if (
      !same(target, candidateSchema.parse(hostProof.request)) ||
      !isCoherentMaintenanceCandidate(target)
    ) {
      throw new Error('La preuve de validation ne correspond pas à ce correctif.')
    }
    const receipt = receiptSchema.parse({
      ...target,
      validation: hostProof.validation,
      launch: null
    })
    const key = scopeKey(target.scope)
    this.withDatabase((db) => {
      const review = db
        .prepare('SELECT review FROM pegolottiMaintenanceSourceReview WHERE scopeKey = ?')
        .get(key)
      if (review?.review !== JSON.stringify(reviewSchema.parse(target))) {
        throw new Error('La validation doit correspondre au dernier contrôle de ce correctif.')
      }
      db.prepare(
        `INSERT INTO pegolottiMaintenanceDelivery (scopeKey, profileId, active, document)
           SELECT ?, ?, 0, ? FROM pegolottiMaintenanceSourceReview WHERE scopeKey = ? AND review = ?
           ON CONFLICT(scopeKey) DO NOTHING`
      ).run(key, target.scope.profileId, JSON.stringify(receipt), key, review.review)
    })
    const stored = this.requireReceipt(target.scope)
    const saved = stored.receipt
    if (
      !saved.launch &&
      !saved.validation.signedProofSha256 &&
      receipt.validation.signedProofSha256 &&
      same(saved, {
        ...receipt,
        validation: {
          ...receipt.validation,
          signedProofSha256: undefined,
          signedVersions: undefined
        }
      })
    ) {
      return this.write(stored, receipt, JSON.stringify(reviewSchema.parse(target)))
    }
    if (!same({ ...saved, launch: null }, receipt)) {
      throw new Error('Une autre preuve de validation existe pour cette mission.')
    }
    return saved
  }

  authorize(scope: Scope, authorizationId: string, beforeLaunch: LaunchOrigin): Receipt {
    const stored = this.requireReceipt(scope)
    const { receipt } = stored
    const id = identity.parse(authorizationId)
    const before = launchOriginSchema.parse(beforeLaunch)
    if (before.profileId !== receipt.scope.profileId) {
      throw new Error('Le processus source utilise un autre profil.')
    }
    if (!receipt.validation.signedProofSha256) {
      throw new Error('La livraison exige une preuve de publication signée.')
    }
    if (receipt.launch?.authorizationId === id && same(receipt.launch.before, before)) {
      return receipt
    }
    if (
      maintenanceDeliveryStage(receipt) !== 'verified' ||
      this.readSourceReview(scope)?.delivery !== 'verified'
    ) {
      throw new Error('La livraison exige un candidat vérifié et une autorisation unique.')
    }
    return this.write(
      stored,
      {
        ...receipt,
        launch: {
          authorizationId: id,
          before,
          candidate: { id: randomUUID(), outcome: null },
          rollback: null
        }
      },
      JSON.stringify(reviewSchema.parse(receipt))
    )
  }

  recordObservation(input: { scope: Scope; attemptId: string; outcome: ProbeOutcome }): Receipt {
    const stored = this.requireReceipt(input.scope)
    const { receipt } = stored
    const { launch } = receipt
    const outcome = probeOutcomeSchema.parse(input.outcome)
    const isRollback = launch?.rollback?.id === input.attemptId
    const attempt = isRollback ? launch?.rollback : launch?.candidate
    if (!launch || !attempt || attempt.id !== input.attemptId) {
      throw new Error('La sonde ne correspond pas à ce lancement.')
    }
    if (attempt.outcome) {
      if (!same(attempt.outcome, outcome)) {
        throw new Error('Ce lancement a déjà un résultat attesté.')
      }
      return receipt
    }
    if (
      !launch.before ||
      !receipt.validation.signedProofSha256 ||
      (outcome.status === 'ready' &&
        (outcome.profileId !== receipt.scope.profileId ||
          !same(outcome.artifact, isRollback ? receipt.incumbent : receipt.candidate)))
    ) {
      throw new Error('La version ou le profil observé ne correspond pas au lancement.')
    }
    if (
      outcome.status === 'ready' &&
      (outcome.processId === launch.before.processId ||
        outcome.instanceId === launch.before.instanceId)
    ) {
      throw new Error('La sonde doit attester un nouveau processus pour ce lancement.')
    }
    const completed = { ...attempt, outcome, observedAt: new Date().toISOString() }
    const next = isRollback
      ? { ...launch, rollback: completed }
      : {
          ...launch,
          candidate: completed,
          rollback: outcome.status === 'failed' ? { id: randomUUID(), outcome: null } : null
        }
    return this.write(stored, { ...receipt, launch: next })
  }

  cancelUnstartedInstall(scope: Scope, authorizationId: string): void {
    const stored = this.requireReceipt(scope)
    if (
      stored.receipt.launch?.authorizationId === authorizationId &&
      !stored.receipt.launch.candidate.outcome &&
      !stored.receipt.launch.rollback
    ) {
      this.write(stored, { ...stored.receipt, launch: null })
    }
  }

  private storedReceipt(scope: Scope): StoredReceipt | null {
    return this.withDatabase((db) =>
      storedReceipt(
        db
          .prepare('SELECT document FROM pegolottiMaintenanceDelivery WHERE scopeKey = ?')
          .get(scopeKey(scope))
      )
    )
  }

  private requireReceipt(scope: Scope): StoredReceipt {
    const stored = this.storedReceipt(scope)
    if (!stored) {
      throw new Error('Aucune preuve de livraison pour cette mission.')
    }
    return stored
  }

  private write(
    previous: StoredReceipt,
    receipt: Receipt,
    latestReview: string | null = null
  ): Receipt {
    const stage = maintenanceDeliveryStage(receipt)
    // A failed rollback retains the launch claim until an operator resolves the recovery.
    const active =
      stage === 'candidate-pending' || stage === 'rollback-pending' || stage === 'recovery-needed'
    const result = this.withDatabase((db) =>
      db
        .prepare(
          `UPDATE pegolottiMaintenanceDelivery SET active = ?, document = ?
           WHERE scopeKey = ? AND document = ?
             AND (? IS NULL OR ? = (
               SELECT review FROM pegolottiMaintenanceSourceReview
               WHERE scopeKey = pegolottiMaintenanceDelivery.scopeKey
             ))`
        )
        .run(
          Number(active),
          JSON.stringify(receipt),
          scopeKey(receipt.scope),
          previous.document,
          latestReview,
          latestReview
        )
    )
    if (result.changes !== 1) {
      throw new Error('Le dossier de livraison a changé. Relire la preuve avant de reprendre.')
    }
    return receipt
  }
}
