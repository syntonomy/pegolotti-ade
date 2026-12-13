import type {
  ConnectorCartRecovery,
  ConnectorCartRecoverySnapshot
} from '../../shared/pegolotti-connector-cart-recovery'
import { sameConnectorLiveCartBaseline as sameCart } from './connector-live-cart-baseline'

export const sameConnectorCartContext = (
  left: ConnectorCartRecoverySnapshot,
  right: ConnectorCartRecoverySnapshot
) => JSON.stringify(left.contextKey) === JSON.stringify(right.contextKey)

export function canRestoreConnectorCartLine(
  journal: ConnectorCartRecovery,
  current: ConnectorCartRecoverySnapshot
): boolean {
  const { baseline, lastConfirmed, product, pending } = journal
  if (!sameConnectorCartContext(lastConfirmed, current)) {
    return false
  }
  const matching = current.cart.lines.filter((line) => line.productId === product.id)
  const prior = lastConfirmed.cart.lines.find((line) => line.productId === product.id)
  const actual = matching[0]
  const others = (snapshot: ConnectorCartRecoverySnapshot) => ({
    ...snapshot.cart,
    totalCents: undefined,
    lines: snapshot.cart.lines.filter((line) => line.productId !== product.id)
  })
  if (
    matching.length > 1 ||
    !sameCart(others(current), others(baseline)) ||
    !sameCart(others(lastConfirmed), others(baseline)) ||
    ![prior?.quantity ?? 0, pending?.beforeQuantity, pending?.quantity].includes(
      actual?.quantity ?? 0
    )
  ) {
    return false
  }
  if (sameCart(current.cart, lastConfirmed.cart)) {
    return true
  }
  if (
    !prior &&
    actual &&
    pending?.beforeQuantity === 0 &&
    pending.quantity === actual.quantity &&
    current.contextKey !== null &&
    actual.amountCents != null &&
    current.cart.totalCents != null &&
    lastConfirmed.cart.totalCents != null &&
    (actual.variantKey === undefined
      ? (actual.variant ?? null) === (product.variant ?? null)
      : actual.variantKey === product.id)
  ) {
    return (
      Math.abs(current.cart.totalCents - lastConfirmed.cart.totalCents - actual.amountCents) <= 1
    )
  }
  if (
    !prior ||
    !actual ||
    prior.quantity <= 0 ||
    actual.quantity <= 0 ||
    prior.amountCents == null ||
    actual.amountCents == null ||
    prior.id !== actual.id ||
    prior.variant !== actual.variant ||
    prior.variantKey !== actual.variantKey ||
    Math.abs(prior.amountCents * actual.quantity - actual.amountCents * prior.quantity) > 1 ||
    current.cart.totalCents == null ||
    lastConfirmed.cart.totalCents == null
  ) {
    return false
  }
  return (
    Math.abs(
      current.cart.totalCents -
        lastConfirmed.cart.totalCents -
        actual.amountCents +
        prior.amountCents
    ) <= 1
  )
}
