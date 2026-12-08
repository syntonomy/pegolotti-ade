import { readPegolottiConnectorActivation } from './pegolotti-connector-activation'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { connectorInitialImportProgress } from './pegolotti-connector-workflow-overview'

export async function readConnectorImportProgress(profileId: string, taskId: string) {
  const receipt = await readPegolottiConnectorActivation(taskId)
  if (receipt?.status !== 'activated') {
    return {
      success: true,
      text: JSON.stringify({
        activation: receipt
          ? { status: receipt.status, ...('reason' in receipt && { reason: receipt.reason }) }
          : { status: 'pending' },
        import: {
          status:
            receipt && ['rejected', 'failed', 'blocked'].includes(receipt.status)
              ? 'blocked'
              : 'waiting-activation'
        },
        ...((!receipt || receipt.status === 'validating' || receipt.status === 'waiting') && {
          nextCheckAfterMs: 30_000
        })
      })
    }
  }
  const service = getPegolottiServiceForProfile(profileId)
  const state = await service.commerce.state(receipt.supplierId)
  const records = await service.supplierRecords('suppliers')
  const supplier = records.suppliers.find(({ id }) => id === receipt.supplierId)
  const overview =
    records.view === 'suppliers'
      ? records.overview.find(({ supplierId }) => supplierId === receipt.supplierId)
      : undefined
  const progress = connectorInitialImportProgress(state, supplier)
  return {
    success: true,
    text: JSON.stringify({
      activation: { status: receipt.status, supplierId: receipt.supplierId },
      import: progress,
      ...(progress.status === 'running' && { nextCheckAfterMs: 30_000 }),
      catalogue: state,
      commandes: overview?.orderCount,
      commandesAvecDetails: overview?.detailedOrderCount,
      factures: overview?.invoiceCount,
      modeFactures: supplier?.invoiceImport,
      portailCommande: service.supportsSupplierOrderPortal(receipt.supplierId)
    })
  }
}
