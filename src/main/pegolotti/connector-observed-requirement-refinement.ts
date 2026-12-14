import { isDeepStrictEqual } from 'node:util'
import {
  normalizeSupplierOrderCategory,
  type PegolottiSupplierOrderRequirement
} from '../../shared/pegolotti-supplier-order-requirements'
import { readSupplierOrderConditionScope } from './supplier-order-condition-scope'

const spaced = (text: string) => text.replace(/\s+/gu, ' ').trim().toLowerCase()

// The quote must start and end on word boundaries so a cut word cannot change its reading.
function quotesWholeWords(message: string, quote: string): boolean {
  const text = spaced(message)
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
    const before = text[at - 1] ?? ' '
    const after = text[at + quote.length] ?? ' '
    if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) {
      return true
    }
  }
  return false
}

// A manifest rule covers an observed one when equal, or when a quoted portal sentence narrows its unknown scope.
export function connectorRequirementCovers(
  rule: PegolottiSupplierOrderRequirement,
  known: PegolottiSupplierOrderRequirement,
  message: string | undefined
): boolean {
  const sameValue =
    rule.kind === 'minimum-quantity' && known.kind === 'minimum-quantity'
      ? rule.minimum === known.minimum && rule.unit === known.unit
      : rule.kind === 'minimum-amount' &&
        known.kind === 'minimum-amount' &&
        rule.minimumCents === known.minimumCents &&
        rule.currency === known.currency &&
        rule.taxBasis === known.taxBasis
  if (!sameValue || rule.sourceUrl !== known.sourceUrl) {
    return false
  }
  const { scope } = rule
  if (isDeepStrictEqual(scope, known.scope)) {
    return true
  }
  const quote = rule.refinement && spaced(rule.refinement.quote)
  if (
    known.scope.kind !== 'unknown' ||
    !quote ||
    !message ||
    !quotesWholeWords(message, quote) ||
    (known.scope.fulfillment ?? undefined) !== (scope.fulfillment ?? undefined) ||
    readSupplierOrderConditionScope(quote) === null
  ) {
    return false
  }
  if (scope.kind === 'cart') {
    return readSupplierOrderConditionScope(quote)?.kind === 'cart'
  }
  return (
    scope.kind === 'category' &&
    Boolean(scope.category) &&
    `-${normalizeSupplierOrderCategory(quote)}-`.includes(
      `-${normalizeSupplierOrderCategory(scope.category!)}-`
    )
  )
}
