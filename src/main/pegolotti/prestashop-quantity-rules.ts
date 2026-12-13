import type { Element } from 'hast'
import { PEGOLOTTI_CART_MAX_QUANTITY } from '../../shared/pegolotti-cart-schema'
import { attribute } from './supplier-html'

function positiveQuantity(value: unknown): number | undefined {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof parsed === 'number' &&
    Number.isSafeInteger(parsed) &&
    parsed > 0 &&
    parsed <= PEGOLOTTI_CART_MAX_QUANTITY
    ? parsed
    : undefined
}

export function readPrestaShopQuantityRules(input?: Element, minimalQuantity?: unknown) {
  const minimum = positiveQuantity(input && attribute(input, 'min'))
  const publishedMinimum = positiveQuantity(minimalQuantity)
  const quantityStep = positiveQuantity(input && attribute(input, 'step'))
  const threshold = Math.max(minimum ?? 1, publishedMinimum ?? 1)
  const minQuantity =
    minimum === undefined && publishedMinimum === undefined
      ? undefined
      : minimum !== undefined && quantityStep
        ? minimum + Math.ceil((threshold - minimum) / quantityStep) * quantityStep
        : threshold
  return {
    ...(minQuantity !== undefined && { minQuantity }),
    ...(quantityStep !== undefined && { quantityStep })
  }
}
