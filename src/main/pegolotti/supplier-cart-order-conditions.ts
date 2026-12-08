import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter } from './supplier-adapter'

export function withSupplierCartOrderConditions(
  cart: SupplierAdapter['cart'],
  readConditions: (cart: PegolottiSupplierCart, account: string) => Promise<PegolottiSupplierCart>
): SupplierAdapter['cart'] {
  return (
    cart && {
      ...cart,
      read: async (account) => readConditions(await cart.read(account), account),
      change: async (account, ...args) =>
        readConditions(await cart.change(account, ...args), account)
    }
  )
}
