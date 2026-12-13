import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { connectorManifestId } from './connector-activation-record'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import type { ConnectorProgramSessionOptions } from './connector-program-failure-observer'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { createDeclarativeSupplierSession } from './declarative-supplier-session'
import { createEasyCmdCartSelection } from './easycmd-cart-selection'
import { createEasyCmdSupplierAdapter } from './easycmd-supplier-adapter'
import { createEasyCmdSupplierSession } from './easycmd-supplier-session'
import { createOdooSupplierAdapter } from './odoo-supplier-adapter'
import { createOdooSupplierSession } from './odoo-supplier-session'
import type { SupplierAdapter } from './supplier-adapter'
import type { SupplierPortalSession } from './supplier-portal-session'

export type OrderDraftDiscarded = (
  supplierId: PegolottiLiveSupplierId,
  accountKey: string,
  orderId: string
) => Promise<void>
type ConnectorOptions = ConnectorProgramSessionOptions & {
  onOrderDraftDiscarded?: OrderDraftDiscarded
  preserveEmptyOrderDraft?: string
}

export function createSupplierConnector(
  profileId: string,
  manifest: ConnectorDeliveryManifest,
  options?: ConnectorOptions,
  captureProtocolCart?: (cart: SupplierAdapter['cart']) => void
): { session: SupplierPortalSession; adapter: SupplierAdapter } {
  const id = connectorManifestId(manifest)
  if (manifest.version === 2) {
    const session = createOdooSupplierSession(profileId, id, manifest, options)
    return {
      session,
      adapter: createOdooSupplierAdapter(manifest, id, session, captureProtocolCart)
    }
  }
  if (manifest.version === 4) {
    const session = createEasyCmdSupplierSession(profileId, id, manifest, options)
    const onDiscarded = options?.passive ? undefined : options?.onOrderDraftDiscarded
    const adapter = createEasyCmdSupplierAdapter(
      id,
      manifest,
      session,
      manifest.orderDraft ? createEasyCmdCartSelection(profileId, id) : undefined,
      onDiscarded ? (account, order) => onDiscarded(id, account, order) : undefined,
      options?.preserveEmptyOrderDraft
    )
    if (adapter.cart) {
      captureProtocolCart?.(adapter.cart)
    }
    return { session, adapter }
  }
  const session = createDeclarativeSupplierSession(profileId, id, manifest, options)
  return {
    session,
    adapter: createDeclarativeSupplierAdapter(id, manifest, session, captureProtocolCart)
  }
}
