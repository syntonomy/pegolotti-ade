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
    if (condition.kind === 'portal-blocker' || !condition.blocksCheckout) {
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
    const current =
      evaluated?.kind === 'minimum-quantity'
        ? evaluated.current
        : evaluated?.kind === 'minimum-amount'
          ? evaluated.currentCents
          : null
    const minimum =
      condition.kind === 'minimum-quantity' ? condition.minimum : condition.minimumCents
    const publishedCurrent =
      condition.kind === 'minimum-quantity' ? condition.current : condition.currentCents
    const unitPrice =
      line && Number.isSafeInteger(line.amountCents) && line.amountCents! > 0 && line.quantity > 0
        ? line.amountCents! / line.quantity
        : null
    const amountEligible =
      condition.kind !== 'minimum-amount' ||
      (scope.kind === 'cart' &&
        condition.currency === 'EUR' &&
        condition.taxBasis !== null &&
        condition.taxBasis === cart.totalTaxBasis &&
        (!scope.fulfillment || scope.fulfillment === cart.fulfillment) &&
        unitPrice !== null)
    if (
      !line ||
      !member ||
      !amountEligible ||
      current === null ||
      (publishedCurrent !== null && publishedCurrent !== current) ||
      !Number.isSafeInteger(minimum) ||
      current >= minimum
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
      line.quantity +
        Math.ceil((minimum - current) / (condition.kind === 'minimum-amount' ? unitPrice! : 1)) -
        1,
      maximum
    )
    if (quantity !== undefined) {
      return [
        { quantity, identity: supplierOrderRequirementIdentity(condition), kind: condition.kind }
      ]
    }
    untested++
    return []
  })
  return { checks, untested }
}

export function assertConnectorCartThreshold(cart: PegolottiSupplierCart, identity: string): void {
  const condition = cart.orderConditions?.find(
    (entry) =>
      entry.kind !== 'portal-blocker' && supplierOrderRequirementIdentity(entry) === identity
  )
  const current =
    condition?.kind === 'minimum-quantity'
      ? condition.current
      : condition?.kind === 'minimum-amount'
        ? condition.currentCents
        : null
  const minimum =
    condition?.kind === 'minimum-quantity'
      ? condition.minimum
      : condition?.kind === 'minimum-amount'
        ? condition.minimumCents
        : null
  if (
    !condition ||
    current === null ||
    minimum === null ||
    current < minimum ||
    condition.blocksCheckout
  ) {
    throw new Error('La lecture du panier ne confirme pas le seuil de commande testé.')
  }
}
