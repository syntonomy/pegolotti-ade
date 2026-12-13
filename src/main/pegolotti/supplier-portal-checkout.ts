import type { SupplierAdapter } from './supplier-adapter'
import type { SupplierPortalSession } from './supplier-portal-session'
import {
  supplierOrderCartPath,
  type SupplierOrderPortalConfiguration
} from './supplier-portal-order-conditions'

export function createSupplierCheckout(
  manifest: SupplierOrderPortalConfiguration,
  transport: Partial<Pick<SupplierPortalSession, 'openCheckout'>>,
  readCart: NonNullable<SupplierAdapter['cart']>['read'],
  observedCheckoutPath: () => string | undefined
): SupplierAdapter['openCheckout'] {
  const checkout = manifest.checkout
  const cartPath = supplierOrderCartPath(manifest)
  const nativeCart = manifest.version !== 1 || manifest.prestashopCart
  if (!transport.openCheckout || !cartPath || (checkout?.state !== 'supported' && !nativeCart)) {
    return undefined
  }
  const open = transport.openCheckout.bind(transport)
  return async (account, assertCurrent) => {
    assertCurrent()
    const cart = await readCart(account)
    if (!cart.lines.some(({ quantity }) => quantity > 0)) {
      throw new Error('Le panier fournisseur est vide.')
    }
    assertCurrent()
    const blocked = cart.orderConditions?.some((condition) => condition.blocksCheckout)
    const review = blocked
      ? undefined
      : checkout?.state === 'supported'
        ? (checkout.reviewPath ?? observedCheckoutPath())
        : observedCheckoutPath()
    return open(
      {
        cartUrl: new URL(cartPath, manifest.origin).href,
        ...(review && { reviewUrl: new URL(review, manifest.origin).href })
      },
      assertCurrent
    )
  }
}
