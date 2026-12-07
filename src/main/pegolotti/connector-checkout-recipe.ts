import assert from 'node:assert/strict'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { SupplierAdapter } from './supplier-adapter'
import type { SupplierCheckoutTarget } from './supplier-checkout-browser'

export function connectorCheckoutRecipe(manifest: PegolottiConnectorManifest) {
  const { checkout, origin, routes } = manifest
  const prestaCart = manifest.version === 1 && manifest.prestashopCart
  const nativeCart = manifest.version === 2 || prestaCart
  let opened = false
  return {
    async openCheckout(
      this: void,
      { cartUrl, reviewUrl }: SupplierCheckoutTarget,
      assertCurrent: () => void
    ): Promise<'checkout' | 'cart'> {
      assert(checkout?.state === 'supported' || nativeCart)
      assert(!opened, 'La recette a ouvert plusieurs fenêtres de paiement.')
      const cartPath = (checkout?.state === 'supported' && checkout.cartPath) || routes.cart
      assert(cartPath)
      assert.equal(
        cartUrl,
        new URL(
          !(checkout?.state === 'supported' && checkout.cartPath) && prestaCart
            ? `${cartPath}?action=show`
            : cartPath,
          origin
        ).href
      )
      if (reviewUrl) {
        assert(checkout?.state === 'supported')
        assert.equal(reviewUrl, new URL(checkout.reviewPath, origin).href)
      }
      assertCurrent()
      opened = true
      return reviewUrl ? 'checkout' : 'cart'
    },
    async verify(adapter: SupplierAdapter) {
      if (checkout?.state === 'supported' || nativeCart) {
        assert(adapter.openCheckout)
        assert(adapter.verifyAccount)
        const account = await adapter.verifyAccount()
        await assert.rejects(adapter.openCheckout(`${account}-autre`, () => {}))
        assert(!opened, 'La recette a ouvert le paiement pour un autre compte.')
        const result = await adapter.openCheckout(account, () => {})
        assert(result === 'checkout' || result === 'cart')
        assert(opened, 'La recette n’a pas ouvert le récapitulatif.')
      } else {
        assert.equal(adapter.openCheckout, undefined)
      }
      return checkout
    }
  }
}
