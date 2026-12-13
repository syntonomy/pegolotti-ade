import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { SupplierStorageClient } from './database-worker/supplier-storage-client'
import type { ReviewLeaseRecord } from './pegolotti-order-case-turn-authority'
import {
  observeSupplierOrderCatalogueCaseDelivery,
  type SupplierOrderCatalogueCaseDelivery,
  type SupplierOrderCatalogueDeliveryHost,
  type SupplierOrderCatalogueReviewSession
} from './supplier-order-catalogue-case-delivery'

type RetryDependencies = {
  cases: Pick<
    SupplierStorageClient['orderCatalogueCases'],
    'retryRefs' | 'readDelivery' | 'reserveRetry'
  >
  host: SupplierOrderCatalogueDeliveryHost
  ownsSupplier(
    destination: SupplierOrderCatalogueReviewSession,
    supplierId: PegolottiLiveSupplierId
  ): boolean
  managedSessionAuthority(
    delivery: SupplierOrderCatalogueCaseDelivery,
    active: () => SupplierOrderCatalogueReviewSession | null
  ): Promise<ReviewLeaseRecord | null>
}

type RetryReservation = {
  delivery: SupplierOrderCatalogueCaseDelivery | null
  nextCursor: string | null
  retryAt?: number
}

export function createPegolottiOrderCaseRetryReservations({
  cases,
  host,
  ownsSupplier,
  managedSessionAuthority
}: RetryDependencies) {
  async function reserveRetryBatch(
    suppliers: readonly PegolottiLiveSupplierId[],
    destination: SupplierOrderCatalogueReviewSession,
    after: string | null
  ): Promise<RetryReservation> {
    const scope = suppliers.filter((supplier) => ownsSupplier(destination, supplier))
    const size = 8
    const refs = await cases.retryRefs(scope, destination, after, size + 1)
    let retryAt: number | undefined
    for (const ref of refs.slice(0, size)) {
      if (ref.notBefore && ref.notBefore > Date.now()) {
        retryAt = Math.min(retryAt ?? ref.notBefore, ref.notBefore)
        continue
      }
      const original = await cases.readDelivery({
        supplierId: ref.supplierId,
        caseId: ref.caseId,
        evidenceRevision: ref.evidenceRevision
      })
      if (!original) {
        continue
      }
      // A retry continues in its original conversation, even after newer cases moved to a fresh one.
      const continued = () => ({ ...destination, sessionId: original.sessionId })
      if (!(await managedSessionAuthority(original, continued))) {
        continue
      }
      const state = await observeSupplierOrderCatalogueCaseDelivery(host, original, true)
      if (
        state.kind === 'turn' &&
        state.retryProof &&
        (await managedSessionAuthority(original, continued))
      ) {
        const retry = await cases.reserveRetry(scope, original, state.retryProof)
        if (retry) {
          return { delivery: retry, nextCursor: null }
        }
      }
    }
    return {
      delivery: null,
      nextCursor: refs.length > size ? refs[size - 1]!.caseId : null,
      ...(retryAt && { retryAt })
    }
  }

  const retryBatches = new Map<string, ReturnType<typeof reserveRetryBatch>>()
  function reserveRetry(
    ...args: Parameters<typeof reserveRetryBatch>
  ): ReturnType<typeof reserveRetryBatch> {
    const key = JSON.stringify(args)
    const current = retryBatches.get(key)
    if (current) {
      return current
    }
    const pending = reserveRetryBatch(...args).finally(() => {
      retryBatches.delete(key)
    })
    retryBatches.set(key, pending)
    return pending
  }

  return reserveRetry
}
