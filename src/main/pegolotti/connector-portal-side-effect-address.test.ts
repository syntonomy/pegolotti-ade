import { expect, it } from 'vitest'
import { isConnectorSideEffectGet } from './connector-portal-side-effect-address'

const refused = (address: string) =>
  isConnectorSideEffectGet(new URL(address, 'https://shop.example'))

it('refuses GET addresses that write the cart, sign out or validate an order', () => {
  for (const address of [
    '/produits?add-to-cart=123',
    '/panier?remove_item=abc',
    '/commande?submitReorder=&id_order=12',
    '/cart/add.js?id=4&quantity=1',
    '/cart/clear.js',
    '/cart/additem/42',
    '/panier/ajouterproduit/12',
    '/cart/clear',
    '/users/sign_out',
    '/compte?logout=1',
    '/order/placeorder',
    '/commande/confirmer',
    '/commande.php?action=passerCommande',
    '/index.php?controller=cart&delete=1',
    '/#/logout'
  ]) {
    expect(refused(address), address).toBe(true)
  }
})

it('reads pages, data and bundles whose names only resemble a write', () => {
  for (const address of [
    '/api/addresses/12',
    '/api/payments/history',
    '/products/additional-info',
    '/assets/checkout.9f3a.js',
    '/static/add-to-cart.min.js?v=3',
    '/recherche?controller=search&s=riz&submit_search=',
    '/api/orders?page=2&sort=date_add',
    '/marketplace/product/123',
    '/purchase-orders',
    '/#/orders'
  ]) {
    expect(refused(address), address).toBe(false)
  }
})
