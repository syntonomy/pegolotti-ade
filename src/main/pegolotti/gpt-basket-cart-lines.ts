import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketLine } from '../../shared/pegolotti-basket'
import type {
  PegolottiCatalogueProduct,
  PegolottiSupplierCart
} from '../../shared/pegolotti-catalogue'
import type { BasketCartTarget } from './basket-cart-application-store'
import { assertPegolottiCartLineVariant } from './supplier-cart-expectation'

export type BasketDispatchCartTarget = BasketCartTarget & {
  name: string
  lines: PegolottiBasketLine[]
}
type CartLine = PegolottiSupplierCart['lines'][number]

export function dispatchCartTargetKey({
  supplierId,
  supplierProductId
}: Pick<BasketCartTarget, 'supplierId' | 'supplierProductId'>): string {
  return JSON.stringify([supplierId, supplierProductId])
}

export function unrelatedDispatchCartLines(
  cart: PegolottiSupplierCart | null,
  supplierId: PegolottiLiveSupplierId,
  targeted: ReadonlySet<string>
): CartLine[] | null {
  if (cart?.supplierId !== supplierId) {
    return null
  }
  return cart.lines
    .filter(
      ({ productId }) =>
        !targeted.has(dispatchCartTargetKey({ supplierId, supplierProductId: productId }))
    )
    .map((line) => ({ ...line }))
}

export function findPegolottiDispatchCartLine(
  cart: PegolottiSupplierCart,
  target: BasketDispatchCartTarget,
  offer: Pick<PegolottiCatalogueProduct, 'variant'> | undefined
) {
  if (cart.supplierId !== target.supplierId) {
    throw new Error('Le panier ne correspond pas à ce fournisseur.')
  }
  const lines = cart.lines.filter(({ productId }) => productId === target.supplierProductId)
  if (lines.length > 1 || (lines[0]?.quantity ?? 0) > target.packs) {
    throw new Error(`Vérifie la quantité de « ${target.name} » dans ton panier fournisseur.`)
  }
  if (!offer) {
    throw new Error(`La référence de « ${target.name} » est absente du calcul.`)
  }
  assertPegolottiCartLineVariant(lines[0], offer.variant ?? null)
  return lines[0]
}

export function hasDispatchedCartQuantity(
  cart: PegolottiSupplierCart,
  target: BasketDispatchCartTarget,
  offer: Pick<PegolottiCatalogueProduct, 'variant'> | undefined
): boolean {
  try {
    return findPegolottiDispatchCartLine(cart, target, offer)?.quantity === target.packs
  } catch {
    return false
  }
}

export function pegolottiBasketCartTargets(
  lines: readonly PegolottiBasketLine[]
): BasketDispatchCartTarget[] {
  const targets = new Map<string, BasketDispatchCartTarget>()
  for (const line of lines) {
    const key = dispatchCartTargetKey(line)
    const target = targets.get(key)
    targets.set(key, {
      supplierId: line.supplierId,
      supplierProductId: line.supplierProductId,
      name: line.offerName,
      packs: (target?.packs ?? 0) + line.packs,
      lines: [...(target?.lines ?? []), line]
    })
  }
  return [...targets.values()]
}
