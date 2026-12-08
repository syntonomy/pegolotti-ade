import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import {
  isPegolottiCatalogueQuantityValid,
  PEGOLOTTI_CART_MAX_QUANTITY
} from '../../shared/pegolotti-cart-schema'
import {
  normalizeSupplierOrderCategory,
  supplierOrderConditionRequirement,
  supplierOrderRequirementIdentity
} from '../../shared/pegolotti-supplier-order-requirements'
import { evaluateSupplierOrderRequirement } from './supplier-order-requirement-evaluation'
import type { SupplierCatalogueProduct } from './supplier-adapter'

const maximumAdditionalQuantity = 100
type QuantityRules = Pick<SupplierCatalogueProduct, 'minQuantity' | 'quantityStep'>

export function nextConnectorLiveCartQuantity(
  product: QuantityRules,
  line?: QuantityRules,
  after = 0,
  maximum = PEGOLOTTI_CART_MAX_QUANTITY
) {
  for (
    let quantity = Math.max(
      1,
      Math.floor(after) + 1,
      Math.ceil(product.minQuantity ?? 1),
      Math.ceil(line?.minQuantity ?? 1)
    );
    quantity <= maximum;
    quantity++
  ) {
    if (
      isPegolottiCatalogueQuantityValid(quantity, product) &&
      (!line || isPegolottiCatalogueQuantityValid(quantity, line))
    ) {
      return quantity
    }
  }
  return undefined
}

export function connectorLiveCartThresholds(
  cart: PegolottiSupplierCart,
  product: SupplierCatalogueProduct,
  initialQuantity?: number,
  baselineRules?: QuantityRules
) {
  const lines = cart.lines.filter((line) => line.productId === product.id)
  const line = lines.length === 1 ? lines[0] : undefined
  let untested = 0
  const checks = (cart.orderConditions ?? []).flatMap((condition) => {
    if (condition.kind !== 'minimum-quantity' || !condition.blocksCheckout) {
      return []
    }
    const rule = supplierOrderConditionRequirement(condition)
    const scope = condition.scope
    const member =
      line &&
      (scope.kind === 'cart' ||
        (scope.kind === 'products' && scope.productIds?.includes(line.productId)) ||
        (scope.kind === 'category' &&
          line.category &&
          scope.category &&
          normalizeSupplierOrderCategory(line.category) ===
            normalizeSupplierOrderCategory(scope.category)))
    const evaluated = rule && evaluateSupplierOrderRequirement(rule, cart, condition.observedAt)
    const current = evaluated?.kind === 'minimum-quantity' ? evaluated.current : null
    if (
      !line ||
      !member ||
      current === null ||
      (condition.current !== null && condition.current !== current) ||
      !Number.isSafeInteger(condition.minimum) ||
      current >= condition.minimum
    ) {
      untested++
      return []
    }
    const maximum = Math.min(
      PEGOLOTTI_CART_MAX_QUANTITY,
      (initialQuantity ?? line.quantity) + maximumAdditionalQuantity
    )
    const quantity = nextConnectorLiveCartQuantity(
      product,
      {
        minQuantity: line.minQuantity ?? baselineRules?.minQuantity,
        quantityStep: line.quantityStep ?? baselineRules?.quantityStep
      },
      line.quantity + condition.minimum - current - 1,
      maximum
    )
    if (quantity !== undefined) {
      return [{ quantity, identity: supplierOrderRequirementIdentity(condition) }]
    }
    untested++
    return []
  })
  return { checks, untested }
}

export function assertConnectorCartThreshold(cart: PegolottiSupplierCart, identity: string): void {
  const condition = cart.orderConditions?.find(
    (entry) =>
      entry.kind === 'minimum-quantity' && supplierOrderRequirementIdentity(entry) === identity
  )
  if (
    !condition ||
    condition.kind !== 'minimum-quantity' ||
    condition.current === null ||
    condition.current < condition.minimum ||
    condition.blocksCheckout
  ) {
    throw new Error('La lecture du panier ne confirme pas le seuil de commande testé.')
  }
}
