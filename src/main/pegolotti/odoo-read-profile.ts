import type { OdooDocumentReadProfile } from './odoo-invoice-reading'

export type OdooReadProfile = {
  productCardClass: string
  productTitleClass: string
  priceClass: string
  documents?: OdooDocumentReadProfile
}

export const defaultOdooReadProfile: OdooReadProfile = {
  productCardClass: 'oe_product_cart',
  productTitleClass: 'o_wsale_products_item_title',
  priceClass: 'product_price'
}
