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
}
