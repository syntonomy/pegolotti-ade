import type {
  PegolottiCatalogueCartQuantity,
  PegolottiSupplierCart
} from '../../../../shared/pegolotti-catalogue'

// What the owner asked for and the portal has not confirmed yet, by cart line.
export type PegolottiWantedCartQuantity = { change: PegolottiCatalogueCartQuantity; name?: string }
export type PegolottiWantedCartQuantities = ReadonlyMap<string, PegolottiWantedCartQuantity>

const newLine = 'new:'

function productLineId(cart: PegolottiSupplierCart, productId: string): string | undefined {
  const lines = cart.lines.filter((line) => line.productId === productId)
  return lines.length === 1 ? lines[0].id : undefined
}

export function wantedCartQuantityKey(
  cart: PegolottiSupplierCart,
  change: PegolottiCatalogueCartQuantity
): string {
  return change.lineId ?? productLineId(cart, change.productId) ?? `${newLine}${change.productId}`
}

// A product the portal has just added now has its own line: later requests follow that line.
export function followAddedCartLines(
  cart: PegolottiSupplierCart,
  wanted: Map<string, PegolottiWantedCartQuantity>
): void {
  for (const [key, want] of wanted) {
    const lineId =
      key.startsWith(newLine) && want.change.productId !== undefined
        ? productLineId(cart, want.change.productId)
        : undefined
    if (lineId) {
      wanted.delete(key)
      wanted.set(lineId, want)
    }
  }
}

export function showWantedCartQuantities(
  cart: PegolottiSupplierCart,
  wanted: PegolottiWantedCartQuantities
): PegolottiSupplierCart {
  if (!wanted.size) {
    return cart
  }
  let totalCents = cart.totalCents
  const lines = cart.lines.flatMap((line) => {
    const quantity = wanted.get(line.id)?.change.quantity
    if (quantity === undefined) {
      return [line]
    }
    const amountCents =
      line.amountCents != null && line.quantity
        ? Math.round((line.amountCents * quantity) / line.quantity)
        : line.amountCents
    if (totalCents != null && line.amountCents != null && amountCents != null) {
      totalCents += amountCents - line.amountCents
    }
    return quantity > 0 ? [{ ...line, quantity, amountCents }] : []
  })
  for (const [key, { change, name }] of wanted) {
    if (key.startsWith(newLine) && change.productId !== undefined && change.quantity > 0) {
      lines.push({
        id: key,
        productId: change.productId,
        name: name ?? '',
        quantity: change.quantity
      })
    }
  }
  return { ...cart, lines, totalCents }
}
