import { readPegolottiConnectorTaskRequest } from '../pegolotti/connector-onboarding'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { storedInvoices } from './pegolotti-codex-connector-invoice-text-tool'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

/**
 * An automatic repair whose trigger no longer holds on the delivery it was opened to replace:
 * its incident is resolved with none open for the same operation, and the work it was asked for
 * is already done. A review the owner asked for is never closed this way.
 */
export async function connectorRepairTriggerResolved(
  runtime: OrcaRuntimeService,
  profileId: string,
  logs: PegolottiLogStore,
  taskId: string,
  assertCurrent: () => void
): Promise<boolean> {
  const repair = readPegolottiConnectorTaskRequest(runtime, taskId)?.repair
  if (!repair || repair.diagnosis || repair.reviewId) {
    return false
  }
  const active = await pegolottiConnectorStoreForProfile(profileId).activeDelivery(
    repair.supplierId
  )
  assertCurrent()
  if (active?.dispatchId !== repair.replacesDispatchId) {
    return false
  }
  if (repair.scope === 'delivery-terms') {
    return active.manifest.version !== 4 && Boolean(active.manifest.deliveryTerms)
  }
  const incident = await logs.get(repair.incidentId)
  const open = await logs.list({
    supplierId: repair.supplierId,
    operation: repair.operation,
    category: 'incident',
    resolution: 'open'
  })
  assertCurrent()
  if (!incident?.resolvedAt || open.items.length) {
    return false
  }
  if (repair.operation !== 'invoice-analysis') {
    return true
  }
  const backlog = await getPegolottiServiceForProfile(profileId).invoiceWorkflow.backlogFocus([
    repair.supplierId
  ])
  const invoices = await storedInvoices(profileId, repair.supplierId)
  assertCurrent()
  return !backlog && invoices.every(({ analysisStatus }) => analysisStatus === 'complete')
}
