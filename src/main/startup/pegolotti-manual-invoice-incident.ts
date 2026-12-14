import type { PegolottiLog } from '../../shared/pegolotti-logs'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

/** A hand upload on a portal-mode connector is fixed by the user; its layout repair cannot see it. */
export async function manualInvoiceOnPortalConnector(profileId: string, log: PegolottiLog) {
  if (log.operation !== 'invoice-analysis' || !log.lastInvoiceId || !log.supplierId) {
    return false
  }
  const manifest = (
    await pegolottiConnectorStoreForProfile(profileId).activeDelivery(log.supplierId)
  )?.manifest
  if (!manifest || ('invoiceImport' in manifest && manifest.invoiceImport?.mode === 'manual')) {
    return false
  }
  const service = getPegolottiServiceForProfile(profileId)
  return (await service.invoiceRecord(log.supplierId, log.lastInvoiceId))?.source === 'manual'
}
