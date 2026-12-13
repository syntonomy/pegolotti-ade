import { manualInvoiceSource } from '../../shared/pegolotti-connector-document-import'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import type { SupplierAdapter } from './supplier-adapter'
import { connectorManifestId } from './connector-activation-record'

export function archivedConnectorIdentity(manifest: ConnectorDeliveryManifest) {
  const { origin } = manifest
  const id = connectorManifestId(manifest)
  const orderSource = manifest.version === 4 ? 'portal' : manifest.orderSource
  const invoiceImport =
    manifest.version === 4
      ? 'manual'
      : manifest.version === 1
        ? (manifest.invoiceImport?.mode ?? 'portal')
        : 'portal'
  const adapter: SupplierAdapter = {
    id,
    name: manifest.name,
    description: 'Historique du fournisseur',
    connectorArchived: true,
    invoiceImport,
    ...(manifest.version === 1 && manualInvoiceSource(manifest.invoiceImport)),
    orderSource,
    orderHistory: orderSource === 'portal'
  }
  return { id, origin, adapter }
}
