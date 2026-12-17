import type { PegolottiSupplierCart } from '../../../../shared/pegolotti-catalogue'

const storageKey = (key: string): string => `pegolotti.supplier.cart:${key}`

function isCart(value: unknown): value is PegolottiSupplierCart {
  return (
    typeof value === 'object' &&
    value !== null &&
    'supplierId' in value &&
    typeof value.supplierId === 'string' &&
    'lines' in value &&
    Array.isArray(value.lines) &&
    value.lines.every(
      (line: unknown) =>
        typeof line === 'object' &&
        line !== null &&
        'id' in line &&
        typeof line.id === 'string' &&
        'productId' in line &&
        typeof line.productId === 'string' &&
        'name' in line &&
        typeof line.name === 'string' &&
        'quantity' in line &&
        typeof line.quantity === 'number'
    )
  )
}

/** The cart last confirmed by a portal, kept on this computer so a screen shows it at once,
 *  from the first launch on, and refreshes it behind. */
export function lastSupplierCart(key: string): PegolottiSupplierCart | null {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null')
    if (isCart(stored)) {
      return stored
    }
  } catch {
    // An unreadable copy is replaced by the next confirmed cart.
  }
  return null
}

export function keepLastSupplierCart(key: string, cart: PegolottiSupplierCart): void {
  try {
    localStorage.setItem(storageKey(key), JSON.stringify(cart))
  } catch {
    // The next screen then waits for the portal.
  }
}

export function forgetLastSupplierCart(key: string): void {
  try {
    localStorage.removeItem(storageKey(key))
  } catch {
    // Nothing was kept.
  }
}
