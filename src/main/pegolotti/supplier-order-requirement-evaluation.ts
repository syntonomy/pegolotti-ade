import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { PegolottiSupplierOrderCondition } from '../../shared/pegolotti-supplier-order-conditions'
import type { PegolottiSupplierOrderRequirement } from '../../shared/pegolotti-supplier-order-requirements'

export type SupplierOrderConditionCart = Pick<
  PegolottiSupplierCart,
  'lines' | 'totalCents' | 'totalTaxBasis' | 'fulfillment'
>

export function normalizeSupplierOrderCategory(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
}

function currentQuantity(
  requirement: PegolottiSupplierOrderRequirement,
  cart: SupplierOrderConditionCart
): number | null {
  const { scope } = requirement
  if (
    scope.kind === 'unknown' ||
    (scope.fulfillment && cart.fulfillment !== scope.fulfillment) ||
    cart.lines.some(({ quantity }) => !Number.isFinite(quantity) || quantity < 0)
  ) {
    return null
  }
  if (scope.kind === 'category' && (!scope.category || cart.lines.some((line) => !line.category))) {
    return null
  }
  if (scope.kind === 'products' && !scope.productIds?.length) {
    return null
  }
  return cart.lines
    .filter((line) => {
      if (scope.kind === 'products') {
        return scope.productIds?.includes(line.productId)
      }
      return (
        scope.kind === 'cart' ||
        normalizeSupplierOrderCategory(line.category!) ===
          normalizeSupplierOrderCategory(scope.category!)
      )
    })
    .reduce((sum, line) => sum + line.quantity, 0)
}

export function evaluateSupplierOrderRequirement(
  requirement: PegolottiSupplierOrderRequirement,
  cart: SupplierOrderConditionCart,
  observedAt: string
): PegolottiSupplierOrderCondition {
  if (requirement.kind === 'minimum-quantity') {
    const current = currentQuantity(requirement, cart)
    return {
      ...requirement,
      current,
      observedAt,
      blocksCheckout: current !== null && current < requirement.minimum
    }
  }
  const currentCents =
    requirement.scope.kind === 'cart' &&
    (!requirement.scope.fulfillment || cart.fulfillment === requirement.scope.fulfillment) &&
    requirement.taxBasis !== null &&
    cart.totalTaxBasis === requirement.taxBasis &&
    typeof cart.totalCents === 'number' &&
    Number.isSafeInteger(cart.totalCents) &&
    cart.totalCents >= 0
      ? cart.totalCents
      : null
  return {
    ...requirement,
    currentCents,
    observedAt,
    blocksCheckout: currentCents !== null && currentCents < requirement.minimumCents
  }
}
