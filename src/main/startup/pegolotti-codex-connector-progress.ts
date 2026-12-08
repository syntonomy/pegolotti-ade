import {
  pegolottiConnectorStoreForProfile,
  readPegolottiConnectorActivation
} from './pegolotti-connector-activation'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { connectorInitialImportProgress } from './pegolotti-connector-workflow-overview'
import { easyCmdActivationKey } from '../pegolotti/connector-easycmd-activation'
import { requestPegolottiConnectorReview } from './pegolotti-connector-review-request'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'

const unavailable = () => ({
  success: false,
  text: JSON.stringify({ code: 'connector-local-catalogue-unavailable' })
})

export async function readConnectorImportProgress(
  profileId: string,
  taskId: string,
  scope: {
    origin: string
    dispatchId: string
    query?: string
    reason?: string
    repair?: { supplierId: PegolottiLiveSupplierId; replacesDispatchId: string }
  },
  reporting?: {
    runtime: OrcaRuntimeService
    getLogs: () => PegolottiLogStore
    current: () => boolean
  }
) {
  const receipt = await readPegolottiConnectorActivation(taskId)
  const activated = receipt?.status === 'activated' ? receipt : undefined
  const activationStatus = receipt
    ? {
        status: receipt.status,
        ...('reason' in receipt && { reason: receipt.reason }),
        ...(receipt.status === 'rejected' &&
          receipt.diagnostic && { diagnostic: receipt.diagnostic })
      }
    : { status: 'pending' }
  const awaitingImport =
    receipt && ['rejected', 'failed', 'blocked'].includes(receipt.status)
      ? { status: 'blocked', ...('reason' in receipt && { code: receipt.reason }) }
      : { status: 'waiting-activation' }
  const prior = !activated && scope.query !== undefined ? scope.repair : undefined
  if (scope.reason && (!activated || !scope.query || !reporting?.current())) {
    return unavailable()
  }
  if (!activated && !prior) {
    return {
      success: true,
      text: JSON.stringify({
        activation: activationStatus,
        import: awaitingImport,
        ...((!receipt || receipt.status === 'validating' || receipt.status === 'waiting') && {
          nextCheckAfterMs: 30_000
        })
      })
    }
  }
  try {
    const store = pegolottiConnectorStoreForProfile(profileId)
    const supplierId = activated?.supplierId ?? prior!.supplierId
    const dispatchId = activated ? scope.dispatchId : prior!.replacesDispatchId
    const initial = await store.activeDelivery(supplierId)
    if (
      !initial ||
      initial.manifest.origin !== scope.origin ||
      initial.id !== supplierId ||
      (activated && initial.commit !== activated.commit) ||
      (initial.dispatchId !== dispatchId &&
        !(
          activated &&
          initial.manifest.version === 4 &&
          activated.portalProof?.protocol === 'easycmd' &&
          initial.dispatchId === easyCmdActivationKey(taskId)
        ))
    ) {
      return unavailable()
    }
    const matchesSource = async () => {
      const active = await store.activeDelivery(supplierId)
      return (
        active?.id === supplierId &&
        active.commit === initial.commit &&
        active.dispatchId === initial.dispatchId &&
        active.manifest.origin === scope.origin
      )
    }
    if (!(await matchesSource())) {
      return unavailable()
    }
    const service = getPegolottiServiceForProfile(profileId)
    const page =
      scope.query === undefined
        ? undefined
        : await service.commerce.list(supplierId, scope.query, 0, 10)
    const state = page?.state ?? (await service.commerce.state(supplierId))
    const records = await service.supplierRecords('suppliers')
    const supplier = records.suppliers.find(({ id }) => id === supplierId)
    const overview =
      records.view === 'suppliers'
        ? records.overview.find((entry) => entry.supplierId === supplierId)
        : undefined
    const progress = activated ? connectorInitialImportProgress(state, supplier) : awaitingImport
    if (!(await matchesSource()) || getPegolottiServiceForProfile(profileId) !== service) {
      return unavailable()
    }
    let correction
    if (scope.reason) {
      if (
        !activated ||
        !page ||
        !scope.query ||
        !state.runId ||
        state.status !== 'complete' ||
        progress.status !== 'complete' ||
        !reporting?.current()
      ) {
        return unavailable()
      }
      const latest = await service.commerce.state(supplierId)
      if (
        latest.runId !== state.runId ||
        latest.updatedAt !== state.updatedAt ||
        latest.status !== 'complete' ||
        !(await matchesSource()) ||
        !reporting.current()
      ) {
        return unavailable()
      }
      correction = await requestPegolottiConnectorReview(
        reporting.runtime,
        {
          profileId,
          supplierId,
          reason: scope.reason
        },
        reporting.getLogs,
        reporting.current,
        {
          source: 'agent',
          proof: {
            taskId,
            dispatchId: scope.dispatchId,
            query: scope.query,
            scanId: state.runId,
            productIds: page.products.map(({ id }) => id),
            observedAt: new Date().toISOString(),
            commit: activated.commit,
            origin: scope.origin
          }
        }
      )
      if (!reporting.current() || !(await matchesSource())) {
        return unavailable()
      }
    }
    return {
      success: true,
      text: JSON.stringify({
        activation: activated ? { status: activated.status, supplierId } : activationStatus,
        import: progress,
        ...(progress.status === 'running' && { nextCheckAfterMs: 30_000 }),
        catalogue: state,
        ...(page && {
          catalogueLocal: {
            source: activated ? 'local-import' : 'local-before-repair',
            sourceDispatchId: initial.dispatchId,
            origin: scope.origin,
            supplierId,
            query: scope.query ?? '',
            offset: 0,
            limit: 10,
            total: page.total,
            state,
            products: page.products
          }
        }),
        ...(correction && { correction }),
        commandes: overview?.orderCount,
        commandesAvecDetails: overview?.detailedOrderCount,
        factures: overview?.invoiceCount,
        modeFactures: supplier?.invoiceImport,
        portailCommande: service.supportsSupplierOrderPortal(supplierId)
      })
    }
  } catch {
    return unavailable()
  }
}
