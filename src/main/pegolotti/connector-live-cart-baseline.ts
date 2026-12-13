import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { cartRetainsLines } from './supplier-cart-expectation'

export function sameConnectorLiveCartBaseline(
  current: PegolottiSupplierCart,
  baseline: PegolottiSupplierCart
) {
  return (
    current.lines.length === baseline.lines.length &&
    current.totalCents === baseline.totalCents &&
    (current.totalTaxBasis ?? null) === (baseline.totalTaxBasis ?? null) &&
    (current.fulfillment ?? null) === (baseline.fulfillment ?? null) &&
    cartRetainsLines(current, baseline.lines) &&
    baseline.lines.every(
      (before) =>
        current.lines.find((after) => after.id === before.id)?.amountCents === before.amountCents
    )
  )
}

export function withNativeCartQuantityRules(
  baseline: PegolottiSupplierCart,
  native: PegolottiSupplierCart
): PegolottiSupplierCart {
  return {
    ...baseline,
    lines: baseline.lines.map((line) => {
      const entry = native.lines.find((candidate) => candidate.id === line.id)
      return {
        ...line,
        minQuantity: line.minQuantity ?? entry?.minQuantity,
        quantityStep: line.quantityStep ?? entry?.quantityStep
      }
    })
  }
}
