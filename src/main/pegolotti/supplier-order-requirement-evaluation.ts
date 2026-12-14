import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { PegolottiSupplierOrderCondition } from '../../shared/pegolotti-supplier-order-conditions'
import {
  normalizeSupplierOrderCategory,
  type PegolottiSupplierOrderRequirement
} from '../../shared/pegolotti-supplier-order-requirements'

export type SupplierOrderConditionCart = Pick<
  PegolottiSupplierCart,
  'lines' | 'totalCents' | 'totalTaxBasis' | 'fulfillment'
>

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
  const lines = cart.lines.filter((line) => {
    if (scope.kind === 'products') {
      return scope.productIds?.includes(line.productId)
    }
    return (
      scope.kind === 'cart' ||
      normalizeSupplierOrderCategory(line.category!) ===
        normalizeSupplierOrderCategory(scope.category!)
    )
  })
  // A line carries its default category only; no match may mean a parent category, so the portal judges.
  if (scope.kind === 'category' && !lines.length) {
    return null
  }
  return lines.reduce((sum, line) => sum + line.quantity, 0)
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
