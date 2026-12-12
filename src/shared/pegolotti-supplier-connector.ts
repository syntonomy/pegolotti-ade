import type { PegolottiOrderSource } from './pegolotti'

export const PEGOLOTTI_SUPPLIER_CONNECTOR_CONTRACT = 1

export type PegolottiSupplierConnector = {
  version: typeof PEGOLOTTI_SUPPLIER_CONNECTOR_CONTRACT
  session: 'portal' | 'unavailable'
  catalogue: 'portal' | 'unavailable'
  photos: 'published' | 'unavailable'
  promotions: 'product-indicator' | 'unavailable'
  orders: PegolottiOrderSource | 'unavailable'
  invoices: 'portal' | 'manual' | 'unavailable'
  cart: 'portal' | 'portal-variants' | 'unavailable'
  /** Opens the portal's order summary without placing the order. */
  checkout?: 'summary' | 'unavailable'
  /** Order minimums read on the portal; absent when the connector reads none. */
  orderMinimums?: number
}
