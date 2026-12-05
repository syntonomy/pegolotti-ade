import { readPegolottiConnectorActivation } from './pegolotti-connector-activation'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

export async function readConnectorImportProgress(profileId: string, taskId: string) {
  const receipt = await readPegolottiConnectorActivation(taskId)
  if (receipt?.status !== 'activated') {
    return { success: true, text: 'Le connecteur est en attente d’activation.' }
  }
  const service = getPegolottiServiceForProfile(profileId)
  const state = await service.commerce.state(receipt.supplierId)
  const records = await service.supplierRecords('suppliers')
  const supplier = records.suppliers.find(({ id }) => id === receipt.supplierId)
  const overview =
    records.view === 'suppliers'
      ? records.overview.find(({ supplierId }) => supplierId === receipt.supplierId)
      : undefined
  return {
    success: true,
    text: JSON.stringify({
      catalogue: state,
      commandes: overview?.orderCount,
      commandesAvecDetails: overview?.detailedOrderCount,
      factures: overview?.invoiceCount,
      modeFactures: supplier?.invoiceImport,
      portailCommande: service.supportsSupplierOrderPortal(receipt.supplierId)
    })
  }
}
