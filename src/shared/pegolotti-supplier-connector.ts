import type { PegolottiOrderSource } from './pegolotti'
import type { PegolottiConnectorOrdering } from './pegolotti-connector-ordering'

export const PEGOLOTTI_SUPPLIER_CONNECTOR_CONTRACT = 2

export type PegolottiSupplierConnector = {
  version: typeof PEGOLOTTI_SUPPLIER_CONNECTOR_CONTRACT
  session: 'portal' | 'unavailable'
  catalogue: 'portal' | 'unavailable'
  photos: 'published' | 'unavailable'
  promotions: 'product-indicator' | 'unavailable'
  orders: PegolottiOrderSource | 'unavailable'
  invoices: 'portal' | 'manual' | 'unavailable'
  ordering: PegolottiConnectorOrdering
  /** Digest of the declared invoice layout; a change reopens analyses it produced. */
  invoiceLayout?: string
}
