import type { PegolottiCartChange, PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'

export function declarativeCartQuantities(cart: PegolottiSupplierCart): Map<string, number> {
  const quantities = new Map<string, number>()
  for (const { productId, quantity } of cart.lines) {
    quantities.set(productId, (quantities.get(productId) ?? 0) + quantity)
  }
  return quantities
}

export function expectedDeclarativeCartChange(
  cart: PegolottiSupplierCart,
  change: PegolottiCartChange
): Map<string, number> {
  const quantities = declarativeCartQuantities(cart)
  function adjust(productId: string, difference: number) {
    const total = (quantities.get(productId) ?? 0) + difference
    if (Math.abs(total) < 1e-9) {
      quantities.delete(productId)
    } else {
      quantities.set(productId, total)
    }
  }
  if (change.kind === 'add') {
    adjust(change.productId, change.quantity)
  } else {
    const line = cart.lines.find(({ id }) => id === change.lineId)
    if (!line) {
      throw new Error('Cette ligne n’est plus dans le panier fournisseur.')
    }
    adjust(line.productId, -line.quantity)
    if (change.kind === 'set-quantity') {
      adjust(line.productId, change.quantity)
    } else if (change.kind === 'set-variant') {
      adjust(change.productId, line.quantity)
    }
  }
  return quantities
}
