import { decimalMultiplyV25 } from '../../../vendor/pegolotti-gpt/lab/opportunity-logistics-v25.mjs'
import { evaluateFormulaV9 } from '../../../vendor/pegolotti-gpt/lab/workflow-formulas-v9.mjs'
import type { PegolottiBasketLine } from '../../shared/pegolotti-basket'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { dispatchAmountCents } from './gpt-basket-result'
import { isSameStoreOfferPackaging } from '../../shared/pegolotti-store-offer-packaging'

export function sameDispatchOfferPrice(
  current: PegolottiCatalogueProduct,
  previous: PegolottiCatalogueProduct
): boolean {
  return (
    current.supplierId === previous.supplierId &&
    current.id === previous.id &&
    (current.taxBasis !== 'TTC' || Boolean(current.sourceUrl)) &&
    (current.reference ?? null) === (previous.reference ?? null) &&
    (current.sourceUrl ?? null) === (previous.sourceUrl ?? null) &&
    (current.variantGroupId ?? null) === (previous.variantGroupId ?? null) &&
    current.taxBasis === previous.taxBasis &&
    current.amountCents === previous.amountCents &&
    (current.priceBasis ?? null) === (previous.priceBasis ?? null) &&
    (current.fulfillment ?? null) === (previous.fulfillment ?? null) &&
    isSameStoreOfferPackaging(current, previous)
  )
}

export function dispatchLineMatchesOfferPrice(
  line: Pick<PegolottiBasketLine, 'packs' | 'subtotalCents'>,
  {
    amountCents,
    taxBasis,
    priceBasis
  }: Pick<PegolottiCatalogueProduct, 'amountCents' | 'taxBasis' | 'priceBasis'>,
  vatRate: number | null = null
): boolean {
  if (
    (priceBasis != null && priceBasis !== 'pack') ||
    amountCents == null ||
    !Number.isSafeInteger(amountCents) ||
    amountCents < 0 ||
    !Number.isSafeInteger(line.packs) ||
    line.packs < 1
  ) {
    return false
  }
  if (taxBasis === 'HT') {
    return amountCents * line.packs === line.subtotalCents
  }
  if (
    taxBasis !== 'TTC' ||
    vatRate === null ||
    !Number.isFinite(vatRate) ||
    vatRate < 0 ||
    vatRate > 100
  ) {
    return false
  }
  // Keep the Lab's HT conversion and its pack multiplication in the same order.
  const priceHt = evaluateFormulaV9({
    op: 'div',
    args: [amountCents / 100, { op: 'add', args: [1, { op: 'div', args: [vatRate, 100] }] }]
  })
  return (
    typeof priceHt === 'number' &&
    dispatchAmountCents(decimalMultiplyV25(priceHt, line.packs)) === line.subtotalCents
  )
}
