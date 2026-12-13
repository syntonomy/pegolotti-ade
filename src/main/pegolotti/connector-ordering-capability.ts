import {
  connectorOrderingEntry,
  type PegolottiConnectorOrdering
} from '../../shared/pegolotti-connector-ordering'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import type { SupplierAdapter } from './supplier-adapter'

/** Order entry a delivered manifest declares, before any adapter runs. */
export function connectorManifestOrderEntry(
  manifest: ConnectorDeliveryManifest
): PegolottiConnectorOrdering['entry'] {
  if (manifest.version === 4) {
    return connectorOrderingEntry(Boolean(manifest.orderDraft), 'direct-order')
  }
  if (manifest.version === 2) {
    return 'cart'
  }
  return connectorOrderingEntry(Boolean(manifest.routes.cart), manifest.orderEntry)
}

export function supplierAdapterOrdering(
  adapter: Pick<SupplierAdapter, 'cart' | 'orderEntry' | 'openCheckout' | 'orderTerms'>
): PegolottiConnectorOrdering {
  return {
    entry: connectorOrderingEntry(Boolean(adapter.cart), adapter.orderEntry),
    variants: Boolean(adapter.cart?.canChangeVariant),
    checkout: adapter.openCheckout ? 'summary' : 'unavailable',
    orderMinimums: adapter.orderTerms?.requirements.length ?? 0
  }
}
