import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import {
  initializeSupplierOrderCatalogueCaseDeliveries,
  isCurrentSupplierOrderCatalogueDelivery,
  ownsSupplierOrderCatalogueReviewSession,
  parkSupplierOrderCatalogueReview,
  readLatestSupplierOrderCatalogueReviewSession,
  readReservedSupplierOrderCatalogueCaseRefs,
  readSupplierOrderCatalogueCaseDelivery,
  reserveSupplierOrderCatalogueCaseDelivery,
  type SupplierOrderCatalogueIncompleteReview
} from './supplier-order-catalogue-case-reservations'
import type {
  SupplierOrderCatalogueCaseDelivery,
  SupplierOrderCatalogueReviewSession,
  SupplierOrderCatalogueRetryProof
} from './supplier-order-catalogue-case-delivery'
import {
  readSupplierOrderCatalogueRetryRefs,
  reserveSupplierOrderCatalogueRetry
} from './supplier-order-catalogue-case-retries'
import { supplierOrderCatalogueReviewReader } from './supplier-order-catalogue-progress'
import {
  initializeSupplierOrderCatalogueCaseResults,
  persistSupplierOrderCatalogueCaseResult,
  readPendingCaseRefs,
  readSupplierOrderCatalogueCaseReceipt,
  type RecordSupplierOrderCatalogueCaseResult,
  type SupplierOrderCatalogueCaseResult
} from './supplier-order-catalogue-case-results'
import {
  enqueueHistoricalSupplierOrderCatalogueChanges,
  initializeSupplierOrderCatalogueChanges,
  readReadySupplierOrderCatalogueChanges
} from './supplier-order-catalogue-changes'
import {
  persistOrderCases,
  readCurrentCase,
  readOrderCaseEvidence,
  type SupplierOrderCatalogueCase
} from './supplier-order-catalogue-evidence'
import { initializeSupplierOrderCatalogueCaseEvidence } from './supplier-order-catalogue-case-proofs'
import {
  writeSupplierOrderCataloguePublicationAttempt,
  type SupplierOrderCataloguePublicationCall
} from './supplier-order-catalogue-publication-attempts'
import type { OrderCataloguePublicationRefusal } from './supplier-order-catalogue-proposal-evidence'
import { invoiceProductProcessingReader } from './supplier-invoice-product-receipt'

export type { SupplierOrderCatalogueCase } from './supplier-order-catalogue-evidence'

export type SupplierOrderCatalogueCaseRef = {
  supplierId: PegolottiLiveSupplierId
  caseId: string
  evidenceRevision: string
}

export function initializeSupplierOrderCatalogueCases(db: Database): void {
  initializeSupplierOrderCatalogueCaseEvidence(db)
  initializeSupplierOrderCatalogueChanges(db)
  initializeSupplierOrderCatalogueCaseResults(db)
  initializeSupplierOrderCatalogueCaseDeliveries(db)
  enqueueHistoricalSupplierOrderCatalogueChanges(db)
}

export class SupplierOrderCatalogueCases {
  readonly invoiceDocuments = invoiceProductProcessingReader(
    (read) => this.readSnapshot(read),
    (id) => this.acceptsSupplier(id)
  )
  readonly reviews = supplierOrderCatalogueReviewReader(
    (read) => this.readSnapshot(read),
    (id) => this.acceptsSupplier(id)
  )
  readonly progress = this.reviews.progress

  constructor(
    private readonly withDatabase: <T>(work: (db: Database) => T) => T,
    private readonly acceptsSupplier: (supplierId: PegolottiLiveSupplierId) => boolean
  ) {}

  private write<T>(work: (db: Database) => T): T {
    return this.withDatabase((db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = work(db)
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
  }

  private readSnapshot<T>(work: (db: Database) => T): T {
    return this.withDatabase((db) => {
      db.exec('BEGIN')
      try {
        return work(db)
      } finally {
        db.exec('ROLLBACK')
      }
    })
  }

  refresh(supplierId: PegolottiLiveSupplierId, orderId: string): SupplierOrderCatalogueCaseRef[] {
    return this.acceptsSupplier(supplierId)
      ? this.write((db) => persistOrderCases(db, supplierId, orderId) ?? [])
      : []
  }

  captureChanges(suppliers: readonly PegolottiLiveSupplierId[], limit: number) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
      throw new Error('Nombre de commandes à examiner invalide.')
    }
    const scope = [...new Set(suppliers.filter(this.acceptsSupplier))]
    const cases: SupplierOrderCatalogueCaseRef[] = []
    if (!scope.length) {
      return { cases, more: false }
    }
    return this.write((db) => {
      const changes = readReadySupplierOrderCatalogueChanges(db, scope, limit + 1)
      const capture = db.prepare(`DELETE FROM supplierOrderCatalogueChanges
        WHERE supplierId = ? AND orderId = ?`)
      for (const { supplierId, orderId } of changes.slice(0, limit)) {
        const refs = persistOrderCases(db, supplierId, orderId)
        if (refs) {
          capture.run(supplierId, orderId)
          cases.push(...refs)
        }
      }
      return { cases, more: changes.length > limit }
    })
  }

  read(ref: SupplierOrderCatalogueCaseRef): SupplierOrderCatalogueCase | null {
    return this.acceptsSupplier(ref.supplierId)
      ? this.readSnapshot((db) => readCurrentCase(db, ref))
      : null
  }

  readEvidence(ref: SupplierOrderCatalogueCaseRef) {
    return this.acceptsSupplier(ref.supplierId)
      ? this.readSnapshot((db) => readOrderCaseEvidence(db, ref))
      : null
  }

  listPendingRefs(
    suppliers: readonly PegolottiLiveSupplierId[],
    limit: number,
    after: string | null = null
  ) {
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 20 ||
      (after !== null && !/^[a-f0-9]{64}$/.test(after))
    ) {
      throw new Error('Page de dossiers à examiner invalide.')
    }
    const scope = [...new Set(suppliers.filter(this.acceptsSupplier))]
    if (!scope.length) {
      return { refs: [], nextCursor: null }
    }
    return this.readSnapshot((db) => {
      const rows = readPendingCaseRefs(db, scope, limit + 1, after)
      const refs = rows.slice(0, limit).filter((ref) => readCurrentCase(db, ref) !== null)
      return { refs, nextCursor: rows.length > limit ? rows[limit - 1]!.caseId : null }
    })
  }

  readReceipt(ref: SupplierOrderCatalogueCaseRef) {
    return this.acceptsSupplier(ref.supplierId)
      ? this.withDatabase((db) => readSupplierOrderCatalogueCaseReceipt(db, ref))
      : null
  }

  latestReviewSession(botId: string, workspaceId: string): string | null {
    return this.withDatabase((db) =>
      readLatestSupplierOrderCatalogueReviewSession(db, botId, workspaceId)
    )
  }

  ownsReviewSession(botId: string, workspaceId: string, sessionId: string): boolean {
    return this.withDatabase((db) =>
      ownsSupplierOrderCatalogueReviewSession(db, { botId, workspaceId, sessionId })
    )
  }

  readDelivery(ref: SupplierOrderCatalogueCaseRef, initial = false) {
    return this.acceptsSupplier(ref.supplierId)
      ? this.withDatabase((db) => readSupplierOrderCatalogueCaseDelivery(db, ref, initial))
      : null
  }

  isCurrentDelivery(ref: SupplierOrderCatalogueCaseRef, operationId: string): boolean {
    return (
      this.acceptsSupplier(ref.supplierId) &&
      this.withDatabase((db) => isCurrentSupplierOrderCatalogueDelivery(db, ref, operationId))
    )
  }

  reserveReviewDelivery(
    suppliers: readonly PegolottiLiveSupplierId[],
    destination: SupplierOrderCatalogueReviewSession,
    prompt: (ref: SupplierOrderCatalogueCaseRef) => string
  ) {
    const scope = [...new Set(suppliers.filter(this.acceptsSupplier))]
    if (!scope.length) {
      return null
    }
    return this.write((db) => {
      const limit = 8
      const reserved = readReservedSupplierOrderCatalogueCaseRefs(db, scope, destination, limit)
      const existing = reserved.find((ref) => readCurrentCase(db, ref) !== null)
      const ref =
        existing ??
        readPendingCaseRefs(db, scope, limit, null, true).find(
          (candidate) => readCurrentCase(db, candidate) !== null
        )
      return ref
        ? reserveSupplierOrderCatalogueCaseDelivery(db, ref, destination, prompt(ref))
        : null
    })
  }

  parkReview(operationId: string, reason: SupplierOrderCatalogueIncompleteReview): boolean {
    return this.write((db) => parkSupplierOrderCatalogueReview(db, operationId, reason))
  }

  recordPublicationAttempt(
    delivery: SupplierOrderCatalogueCaseDelivery,
    call: SupplierOrderCataloguePublicationCall,
    refusal?: OrderCataloguePublicationRefusal
  ): boolean {
    const { ref, operationId } = delivery
    if (!this.acceptsSupplier(ref.supplierId)) {
      return false
    }
    return this.write((db) => {
      const current = readSupplierOrderCatalogueCaseDelivery(db, ref)
      if (
        current?.operationId !== operationId ||
        current.fingerprint !== delivery.fingerprint ||
        current.sessionId !== delivery.sessionId ||
        current.workspaceId !== delivery.workspaceId ||
        current.botId !== delivery.botId ||
        !isCurrentSupplierOrderCatalogueDelivery(db, ref, operationId) ||
        readSupplierOrderCatalogueCaseReceipt(db, ref)
      ) {
        return false
      }
      return writeSupplierOrderCataloguePublicationAttempt(db, current, call, refusal)
    })
  }

  retryRefs(
    suppliers: readonly PegolottiLiveSupplierId[],
    destination: SupplierOrderCatalogueReviewSession,
    after: string | null,
    size: number
  ) {
    const scope = [...new Set(suppliers.filter(this.acceptsSupplier))]
    return scope.length
      ? this.withDatabase((db) =>
          readSupplierOrderCatalogueRetryRefs(db, scope, destination, after, size)
        )
      : []
  }

  reserveRetry(
    suppliers: readonly PegolottiLiveSupplierId[],
    original: SupplierOrderCatalogueCaseDelivery,
    proof: SupplierOrderCatalogueRetryProof
  ) {
    const { ref } = original
    const scope = [...new Set(suppliers.filter(this.acceptsSupplier))]
    if (!scope.includes(ref.supplierId)) {
      return null
    }
    return this.write((db) => {
      if (!readCurrentCase(db, ref)?.articleId) {
        return null
      }
      const available = readPendingCaseRefs(db, scope, 8, null, true)
      if (available.some((candidate) => readCurrentCase(db, candidate) !== null)) {
        return null
      }
      const current = readSupplierOrderCatalogueCaseDelivery(db, ref)
      if (current?.operationId === original.operationId) {
        reserveSupplierOrderCatalogueRetry(db, original, proof)
      }
      const retry = readSupplierOrderCatalogueCaseDelivery(db, ref)
      return retry &&
        retry.operationId !== original.operationId &&
        isCurrentSupplierOrderCatalogueDelivery(db, ref, retry.operationId)
        ? retry
        : null
    })
  }

  recordResult(
    ref: SupplierOrderCatalogueCaseRef,
    botId: string,
    result: SupplierOrderCatalogueCaseResult,
    operationId?: string
  ): RecordSupplierOrderCatalogueCaseResult {
    if (!this.acceptsSupplier(ref.supplierId)) {
      return { status: 'case-unavailable' }
    }
    return this.write((db) => {
      if (operationId && !isCurrentSupplierOrderCatalogueDelivery(db, ref, operationId)) {
        return { status: 'case-unavailable' }
      }
      const current = readCurrentCase(db, ref)
      return current
        ? persistSupplierOrderCatalogueCaseResult(db, ref, current, botId, result)
        : { status: 'case-unavailable' }
    })
  }
}
