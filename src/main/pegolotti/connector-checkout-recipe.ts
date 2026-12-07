import assert from 'node:assert/strict'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { SupplierAdapter } from './supplier-adapter'
import type { SupplierCheckoutTarget } from './supplier-checkout-browser'

export function connectorCheckoutRecipe(manifest: PegolottiConnectorManifest) {
  const { checkout, origin, routes } = manifest
  let opened = false
  return {
    async openCheckout(
      this: void,
      { cartUrl, reviewUrl }: SupplierCheckoutTarget,
      assertCurrent: () => void
    ): Promise<'checkout'> {
      assert(checkout?.state === 'supported')
      assert(!opened, 'La recette a ouvert plusieurs fenêtres de paiement.')
      const cartPath = checkout.cartPath ?? routes.cart
      assert(cartPath)
      assert.equal(
        cartUrl,
        new URL(
          !checkout.cartPath && manifest.version === 1 && manifest.prestashopCart
            ? `${cartPath}?action=show`
            : cartPath,
          origin
        ).href
      )
      assert.equal(reviewUrl, new URL(checkout.reviewPath, origin).href)
      assertCurrent()
      opened = true
      return 'checkout'
    },
    async verify(adapter: SupplierAdapter) {
      if (checkout?.state === 'supported') {
        assert(adapter.openCheckout)
        assert(adapter.verifyAccount)
        const account = await adapter.verifyAccount()
        await assert.rejects(adapter.openCheckout(`${account}-autre`, () => {}))
        assert(!opened, 'La recette a ouvert le paiement pour un autre compte.')
        assert.equal(await adapter.openCheckout(account, () => {}), 'checkout')
        assert(opened, 'La recette n’a pas ouvert le récapitulatif.')
      } else {
        assert.equal(adapter.openCheckout, undefined)
      }
      return checkout
    }
  }
}
