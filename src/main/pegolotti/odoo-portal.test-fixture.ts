import type { OdooWebsitePortal } from './odoo-html'

export const bullaysOrigin = 'https://bullays.odoo.com'

export const odooTestPortal: OdooWebsitePortal = {
  name: 'Bullay’s',
  origin: bullaysOrigin,
  routes: {
    account: '/my/home',
    login: '/web/login',
    catalogue: '/shop',
    invoices: '/my/invoices',
    cart: '/shop/cart',
    cartAdd: '/shop/cart/add',
    cartUpdate: '/shop/cart/update',
    variant: '/website_sale/get_combination_info'
  }
}
